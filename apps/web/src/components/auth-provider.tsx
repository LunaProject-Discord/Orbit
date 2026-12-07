"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { showNotice } from "@/components/mail/toasts";
import { Button } from "@/components/ui/button";
import {
  ApiError,
  signIn as apiSignIn,
  signOut as apiSignOut,
  completeSsoLogin,
  deleteOrbitAccount,
  fetchMe,
  getToken,
  onUnauthorized,
  type SignInResult,
  type SsoLoginResult,
  type User,
  verifyTwoFactorSignIn,
} from "@/lib/api";
import {
  clearCalendarReminders,
  startCalendarNotifications,
} from "@/lib/calendar/notifications";
import {
  clearCalendarOffline,
  openCalendarOffline,
} from "@/lib/calendar/offline";
import { releasePush } from "@/lib/notifications";
import { clearOffline, openOffline } from "@/lib/offline";
import { signInWithPasskey } from "@/lib/passkey";
import { clearSenderIcons } from "@/lib/sender-icon";

const USER_KEY = "mail.user";

/** 最後にログインを確かめた利用者。サーバーに届かないときに、この利用者として画面を開く。 */
function rememberedUser(): User | null {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(USER_KEY) ?? "null",
    );
    if (!value || typeof value !== "object") return null;
    const { id, email, name } = value as Record<string, unknown>;
    return typeof id === "string" &&
      typeof email === "string" &&
      typeof name === "string"
      ? { id, email, name }
      : null;
  } catch {
    return null;
  }
}

/** 端末内の保存先 (オフライン用) を、この利用者のものにする。 */
function openUserStores(user: User): void {
  void openOffline(user.id);
  void openCalendarOffline(user.id);
}

function rememberUser(user: User): void {
  try {
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // 保存できなくても、サーバーに届く間は使える。
  }
  openUserStores(user);
}

/** 同じ利用者なら、いまの状態をそのまま使う (画面全体を描き直さない)。 */
function signedInAs(user: User) {
  return (current: AuthState): AuthState =>
    current.status === "signed-in" &&
    current.user.id === user.id &&
    current.user.email === user.email &&
    current.user.name === user.name
      ? current
      : { status: "signed-in", user };
}

/** ログイン画面に一度だけ出す知らせ (app/login/page.tsx の takeLoginNotice が読む)。 */
export const LOGIN_NOTICE_KEY = "orbit.login-notice.v1";

function rememberLoginNotice(notice: string): void {
  try {
    // 読む側では消さず、期限で無効にする (開発時の React の二重実行で 2 回目に消えないように)。
    window.sessionStorage.setItem(
      LOGIN_NOTICE_KEY,
      JSON.stringify({ notice, expiresAt: Date.now() + 60_000 }),
    );
  } catch {
    // 出せなくても、ログイン画面は開ける。
  }
}

/** ログアウトした利用者の、端末内に保存した内容を消す。 */
function forgetUser(): void {
  const user = rememberedUser();
  try {
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // 消せなくても、トークンが無ければ画面は開かない。
  }
  if (user) void clearOffline(user.id);
  if (user) void clearCalendarOffline(user.id);
  // 差出人のアイコンの控え (やり取りの相手のドメインが分かる) も消す。
  void clearSenderIcons();
}

import { isAppOAuthReturn, usesAppOAuth } from "@/lib/native/oauth";
import {
  adoptSharedConfig,
  publishSharedConfig,
} from "@/lib/native/shared-config";
import { safeReturnPath } from "@/lib/route";
import { hasServerUrl, isBundledApp } from "@/lib/server-url";

type AuthState =
  | { status: "loading"; user: null }
  | { status: "signed-out"; user: null }
  | { status: "signed-in"; user: User }
  /** サーバーに届かず、ログイン状態を確かめられなかった。 */
  | { status: "unreachable"; user: null };

type AuthContextValue = AuthState & {
  /** two-factor が返ったら、続けて verifyTwoFactor でコードを確かめる。 */
  signIn: (email: string, password: string) => Promise<SignInResult>;
  /** 2 段階認証のコード (認証アプリかバックアップコード) を確かめて、ログインを終える。 */
  verifyTwoFactor: (
    kind: "totp" | "backup",
    code: string,
    trustDevice: boolean,
  ) => Promise<void>;
  signInWithPasskey: () => Promise<void>;
  /**
   * IdP (シングルサインオン) のログイン画面から戻ってきた code と state でログインする。
   * twoFactor が返ったら、ログイン画面で verifyTwoFactor を続ける。
   */
  completeSso: (code: string, state: string) => Promise<SsoLoginResult>;
  /** 利用者の情報 (メールアドレスなど) をサーバーから取り直す。 */
  refreshUser: () => Promise<void>;
  signOut: () => Promise<void>;
  /**
   * Orbit のアカウントを削除し、この端末からもログアウトする。元に戻せない。
   * パスワードを持たない利用者は null (ログインし直した直後だけ受け付けられる)。
   */
  deleteAccount: (password: string | null) => Promise<void>;
  retry: () => void;
  /** 接続先サーバーを替えたあと、未ログインの状態からやり直す。 */
  reset: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth は AuthProvider の内側で使ってください。");
  }
  return value;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: "loading",
    user: null,
  });

  const check = useCallback(async (signal?: AbortSignal) => {
    // スマホアプリでは、ほかの Orbit のアプリの接続先とログインを引き継ぐ。
    if (!getToken()) await adoptSharedConfig();
    if (signal?.aborted) return;
    if (!hasServerUrl() || !getToken()) {
      setState({ status: "signed-out", user: null });
      return;
    }
    try {
      const user = await fetchMe(signal);
      rememberUser(user);
      setState(signedInAs(user));
    } catch (error) {
      if (signal?.aborted) return;
      if (error instanceof ApiError && error.status === 401) {
        setState({ status: "signed-out", user: null });
        return;
      }
      // サーバーに届かなくても、前に確かめた利用者として、端末に保存した内容で開く。
      // (セッションが切れていれば、次に届いたときの 401 でログイン画面へ移る。)
      const user = rememberedUser();
      if (user) {
        rememberUser(user);
        setState(signedInAs(user));
      } else {
        setState({ status: "unreachable", user: null });
      }
    }
  }, []);

  // 前にログインを確かめた利用者が分かっていれば、サーバーの応答を待たずに、その利用者として
  // 画面を開く (ウィンドウやページを開くたびに、通信 1 往復ぶん待たせない)。確認は下の check が
  // 並行して行い、セッションが切れていれば (401) ログイン画面へ移る。
  // 描画の前に決めるため useLayoutEffect で行う (書き出した HTML は「読み込み中」なので、
  // useState の初期値にはできない)。
  useLayoutEffect(() => {
    if (!hasServerUrl() || !getToken()) return;
    const user = rememberedUser();
    if (!user) return;
    openUserStores(user);
    setState((current) =>
      current.status === "loading" ? { status: "signed-in", user } : current,
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void check(controller.signal);
    const unsubscribe = onUnauthorized(() => {
      // セッションが切れた端末に、新着メールの通知が届き続けないようにする。
      void releasePush(false);
      // 端末に予約した予定のリマインダーも消す (次にログインする人に出さない)。
      void clearCalendarReminders();
      // 端末に保存した内容は消さない (接続後に送るメールを預かっているかもしれない)。
      // 消すのは、自分でログアウトしたときだけにする。
      setState({ status: "signed-out", user: null });
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [check]);

  // ログインやログアウトのたびに、ほかの Orbit のアプリが引き継げる内容を更新する。
  const { status } = state;
  useEffect(() => {
    if (status === "signed-in" || status === "signed-out") {
      void publishSharedConfig();
    }
  }, [status]);

  // ログインしているあいだ、予定の通知 (端末の予約・招待の通知) を動かす。
  // 画面 (メール・カレンダー) に関わらず動かす。止めても予約は残す (アプリを閉じても鳴らすため)。
  const userId = state.user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    return startCalendarNotifications(userId);
  }, [userId]);

  /** セッショントークンを受け取ったあと、利用者を確かめて画面を開く。 */
  const enter = useCallback(async () => {
    const user = await fetchMe();
    rememberUser(user);
    setState(signedInAs(user));
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    return {
      ...state,
      signIn: async (email, password) => {
        const result = await apiSignIn(email, password);
        if (result === "signed-in") await enter();
        return result;
      },
      verifyTwoFactor: async (kind, code, trustDevice) => {
        await verifyTwoFactorSignIn(kind, code, trustDevice);
        await enter();
      },
      signInWithPasskey: async () => {
        await signInWithPasskey();
        await enter();
      },
      completeSso: async (code, state) => {
        const result = await completeSsoLogin(code, state);
        if (!result.twoFactor) await enter();
        return result;
      },
      refreshUser: enter,
      signOut: async () => {
        // ログアウトした端末に新着メールの通知が届かないよう、先に送り先を消す。
        await releasePush(true);
        // 端末に予約した予定のリマインダーを消す (OS に残ると次の利用者に出る)。
        await clearCalendarReminders();
        await apiSignOut();
        forgetUser();
        setState({ status: "signed-out", user: null });
      },
      deleteAccount: async (password) => {
        // 失敗したとき (パスワードの間違いなど) は、この端末の状態を何も変えない。
        await deleteOrbitAccount(password);
        // サーバー側の通知の送り先はもう消えているので、端末の登録だけを外す。
        await releasePush(false);
        await clearCalendarReminders();
        await apiSignOut();
        forgetUser();
        rememberLoginNotice("account-deleted");
        setState({ status: "signed-out", user: null });
      },
      retry: () => {
        setState({ status: "loading", user: null });
        void check();
      },
      reset: () => setState({ status: "signed-out", user: null }),
    };
  }, [state, check, enter]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * ログイン状態に応じて画面を出し分ける。
 * 未ログインなら /login へ、ログイン済みで /login に来たら / へ移す。
 * 開こうとしていた URL は /login?next= に控えておき、ログインしたらそこへ戻す。
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const onLoginPage = pathname === "/login" || pathname === "/login/";
  /** 管理画面 (/admin)。管理者のログインは別 (components/admin) なので、ここでは扱わない。 */
  const onAdminPage = pathname === "/admin" || pathname.startsWith("/admin/");
  /** 接続先サーバーの設定画面 (同梱アプリ用)。ログインの前後どちらでも開ける。 */
  const onServerPage = pathname === "/server" || pathname === "/server/";
  /** パスワードの再設定と、招待リンク・公開サーバーでの登録の画面。ログインしていなくても、していても開ける。 */
  const onPasswordPage =
    pathname === "/invite" ||
    pathname === "/invite/" ||
    pathname === "/signup" ||
    pathname === "/signup/" ||
    pathname === "/forgot-password" ||
    pathname === "/forgot-password/" ||
    pathname === "/reset-password" ||
    pathname === "/reset-password/" ||
    // IdP (シングルサインオン) からの戻り先。ページ自身がログインを終えて行き先を決める。
    pathname === "/oauth/sso" ||
    pathname === "/oauth/sso/";

  // スマホアプリから始めた Google / Microsoft のログインが、ブラウザーへ戻ってきたとき。
  // このブラウザーでログインしていなくても、アプリへ引き渡すページをそのまま出す。
  // (読み込み直後に 1 回だけ調べる。ページ側が URL から code を消したあとも、この扱いを保つ。)
  const [appReturn, setAppReturn] = useState(false);
  useEffect(() => {
    if (
      !usesAppOAuth() &&
      window.location.pathname.startsWith("/oauth/") &&
      isAppOAuthReturn(window.location.search)
    ) {
      setAppReturn(true);
    }
  }, []);

  const redirectTo =
    onServerPage || onPasswordPage || onAdminPage || appReturn
      ? null
      : auth.status === "signed-out" && !hasServerUrl()
        ? "server"
        : auth.status === "signed-out" && !onLoginPage
          ? "login"
          : auth.status === "signed-in" && onLoginPage
            ? "app"
            : null;

  useEffect(() => {
    if (redirectTo === "server") {
      router.replace("/server");
    } else if (redirectTo === "login") {
      const next = safeReturnPath(
        `${window.location.pathname}${window.location.search}`,
      );
      router.replace(
        next ? `/login?next=${encodeURIComponent(next)}` : "/login",
      );
    } else if (redirectTo === "app") {
      const params = new URLSearchParams(window.location.search);
      const next = safeReturnPath(params.get("next"));
      // メールアドレスの変更のリンクを、ログイン中のブラウザーで開いたとき。
      if (params.get("notice") === "email-changed") {
        void auth.refreshUser().catch(() => {});
        showNotice("メールアドレスを変更しました。", "info");
      } else if (params.get("error")) {
        showNotice(
          "リンクの有効期限が切れているか、すでに使われています。もう一度やり直してください。",
        );
      }
      // Next.js のページは "/" だけなので、それ以外のパスへはブラウザーに移らせる
      // (配信する側が同じ画面を返す)。
      if (next) window.location.replace(next);
      else router.replace("/");
    }
  }, [redirectTo, router, auth.refreshUser]);

  if (onServerPage || onPasswordPage || onAdminPage || appReturn) {
    return <>{children}</>;
  }

  if (auth.status === "unreachable") {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-semibold text-xl">サーバーに接続できません</h1>
        <p className="text-muted-foreground text-sm">
          ネットワークの状態を確認して、もう一度お試しください。
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" onClick={auth.retry}>
            再試行
          </Button>
          {isBundledApp() && (
            <Button variant="ghost" onClick={() => router.push("/server")}>
              接続先サーバーを変更
            </Button>
          )}
        </div>
      </main>
    );
  }

  if (auth.status === "loading" || redirectTo) {
    return (
      <main
        className="flex flex-1 items-center justify-center p-8"
        aria-busy="true"
      >
        <output className="text-muted-foreground text-sm">読み込み中…</output>
      </main>
    );
  }

  return <>{children}</>;
}
