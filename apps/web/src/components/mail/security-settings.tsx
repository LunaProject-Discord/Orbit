"use client";

import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  LinkIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { renderSVG } from "uqr";
import { useAuth } from "@/components/auth-provider";
import { MIN_PASSWORD_LENGTH } from "@/components/auth-shell";
import { showNotice } from "@/components/mail/toasts";
import { TotpInput } from "@/components/one-time-code-input";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ApiError,
  changeName,
  changePassword,
  confirmTwoFactor,
  deletePasskey,
  disableTwoFactor,
  fetchSecurity,
  fetchSsoLinks,
  listPasskeys,
  NetworkError,
  type Passkey,
  regenerateBackupCodes,
  renamePasskey,
  requestEmailChange,
  type SsoLink,
  setPassword,
  startSsoLink,
  startTwoFactor,
  type TwoFactorSetup,
  unlinkSso,
} from "@/lib/api";
import { useDateStyle } from "@/lib/date-format-settings";
import { type DateStyle, formatShortDate } from "@/lib/format";
import { usesAppOAuth } from "@/lib/native/oauth";
import {
  PasskeyAlreadyRegistered,
  PasskeyCancelled,
  passkeySupported,
  registerPasskey,
} from "@/lib/passkey";
import { isBundledApp } from "@/lib/server-url";

/** ログインの設定の状態。 */
export type SecurityState = {
  twoFactorEnabled: boolean;
  passkeyCount: number;
  /** サーバーが利用者へメールを送れるか (メールアドレスの変更が使えるか)。 */
  mail: boolean;
  /** パスワードを持っているか。false は IdP で作った利用者 (省略は持っている扱い)。 */
  hasPassword?: boolean;
};

/** IdP (シングルサインオン) の結び付け。一般の利用者だけ (管理者は使えない)。 */
export type SsoLinkClient = {
  list: (signal?: AbortSignal) => Promise<SsoLink[]>;
  /** IdP のログイン画面の URL。 */
  startLink: (providerId: string) => Promise<string>;
  unlink: (providerId: string) => Promise<void>;
};

/**
 * ログインの設定を読み書きする先。一般の利用者 (/v1/auth) と管理者 (/v1/admin/auth) で
 * 同じ画面を使うため、呼び出す API をここで差し替える。
 */
export type SecurityClient = {
  fetchStatus: (signal?: AbortSignal) => Promise<SecurityState>;
  changeName: (name: string) => Promise<string>;
  /** null ならメールアドレスの欄を出さない (管理者はメールを持たない)。 */
  requestEmailChange:
    | ((newEmail: string, password: string) => Promise<void>)
    | null;
  changePassword: (
    currentPassword: string,
    newPassword: string,
    revokeOtherSessions: boolean,
  ) => Promise<void>;
  startTwoFactor: (password: string) => Promise<TwoFactorSetup>;
  confirmTwoFactor: (code: string) => Promise<void>;
  disableTwoFactor: (password: string) => Promise<void>;
  regenerateBackupCodes: (password: string) => Promise<string[]>;
  listPasskeys: (signal?: AbortSignal) => Promise<Passkey[]>;
  registerPasskey: (name: string) => Promise<Passkey>;
  renamePasskey: (id: string, name: string) => Promise<void>;
  deletePasskey: (id: string) => Promise<void>;
  /** 名前などが変わったあとに、ログイン中のアカウントの情報を取り直す。 */
  refreshUser: () => Promise<void>;
  /** パスワードを持たない利用者がパスワードを設定する。null なら使わない。 */
  setPassword?: ((newPassword: string) => Promise<void>) | null;
  /** null なら「ログインに使うサービス」を出さない。 */
  sso?: SsoLinkClient | null;
  /**
   * Orbit のアカウントを削除する (一般の利用者だけ)。null なら出さない。
   * パスワードを持たない利用者は null を渡す。
   */
  deleteAccount?: ((password: string | null) => Promise<void>) | null;
};

/** 一般の利用者のログインの設定 (refreshUser は画面側で useAuth から足す)。 */
const userSecurityClient: Omit<SecurityClient, "refreshUser"> = {
  fetchStatus: fetchSecurity,
  changeName,
  requestEmailChange,
  changePassword,
  startTwoFactor,
  confirmTwoFactor,
  disableTwoFactor,
  regenerateBackupCodes,
  listPasskeys,
  registerPasskey: (name) => registerPasskey(name),
  renamePasskey,
  deletePasskey,
  setPassword,
  sso: { list: fetchSsoLinks, startLink: startSsoLink, unlink: unlinkSso },
};

const SecurityClientContext = createContext<SecurityClient | null>(null);

function useSecurityClient(): SecurityClient {
  const client = useContext(SecurityClientContext);
  if (!client) throw new Error("SecurityClient がありません。");
  return client;
}

/** サーバーの応答を、画面に出す文にする。null は「何も出さない」(利用者が取りやめた)。 */
function messageOf(error: unknown): string | null {
  if (error instanceof PasskeyCancelled) return null;
  if (error instanceof PasskeyAlreadyRegistered) {
    return "この端末 (またはセキュリティキー) には、すでにこのアカウントのパスキーが登録されています。";
  }
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  if (error instanceof ApiError) {
    switch (error.code) {
      case "INVALID_PASSWORD":
      case "invalid_password":
        return "パスワードが正しくありません。";
      case "PASSWORD_TOO_SHORT":
        return `パスワードは ${MIN_PASSWORD_LENGTH} 文字以上にしてください。`;
      case "PASSWORD_TOO_LONG":
        return "パスワードが長すぎます。";
      case "INVALID_CODE":
        return "コードが正しくありません。認証アプリに表示されている、現在のコードを入力してください。";
      case "PASSWORD_ALREADY_SET":
        return "パスワードはすでに設定されています。画面を読み込み直してください。";
      case "last_login_method":
        return "ほかにログインの方法がないため、解除できません。先にパスワードを設定するか、パスキーを登録してください。";
      case "provider_unavailable":
        return "このログイン方法は現在使えません。管理者にお問い合わせください。";
      case "provider_unreachable":
        return "ログイン先のサービスに接続できませんでした。時間をおいてもう一度お試しください。";
      case "same_email":
        return "現在のメールアドレスと同じです。";
      case "mail_disabled":
        return "このサーバーはメールを送信できないため、変更できません。";
      case "SESSION_NOT_FRESH":
        return "安全のため、ログインしてから時間が経った端末では登録できません。一度ログアウトし、ログインし直してからお試しください。";
      case "SESSION_EXPIRED":
      case "UNAUTHORIZED":
        return "ログインの有効期限が切れました。ログインし直してください。";
    }
    if (error.status === 429) {
      return "試行回数が多すぎます。しばらく待ってからもう一度お試しください。";
    }
  }
  return "処理できませんでした。時間をおいてもう一度お試しください。";
}

type Props = {
  user: { name: string; email: string };
};

/**
 * 設定画面の「ログインとセキュリティ」のページ。
 * Orbit へのログインに使うメールアドレス、パスワード、2 段階認証、パスキーを扱う。
 */
export function SecuritySettings({ user }: Props) {
  const { refreshUser, deleteAccount } = useAuth();
  const client = useMemo<SecurityClient>(
    () => ({ ...userSecurityClient, refreshUser, deleteAccount }),
    [refreshUser, deleteAccount],
  );
  return (
    <SecurityPanel
      client={client}
      name={user.name}
      email={user.email}
      loginName={null}
    />
  );
}

/**
 * ログインの設定の画面の本体。管理画面からは、管理者の API を使う client を渡す。
 */
export function SecurityPanel({
  client,
  name,
  email,
  loginName,
}: {
  client: SecurityClient;
  name: string;
  /** null ならメールアドレスの欄を出さない。 */
  email: string | null;
  /** ログインに使う名前 (管理者)。null なら出さない。 */
  loginName: string | null;
}) {
  return (
    <SecurityClientContext.Provider value={client}>
      <SecurityRows name={name} email={email} loginName={loginName} />
    </SecurityClientContext.Provider>
  );
}

function SecurityRows({
  name,
  email,
  loginName,
}: {
  name: string;
  email: string | null;
  loginName: string | null;
}) {
  const dateStyle = useDateStyle();
  const client = useSecurityClient();
  const { refreshUser } = client;
  const [status, setStatus] = useState<SecurityState | null>(null);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [ssoLinks, setSsoLinks] = useState<SsoLink[] | null>(null);
  const [unlinkTarget, setUnlinkTarget] = useState<SsoLink | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [dialog, setDialog] = useState<
    | null
    | "name"
    | "email"
    | "password"
    | "set-password"
    | "two-factor-setup"
    | "two-factor-disable"
    | "backup-codes"
    | "passkey-add"
    | "delete-account"
  >(null);
  const [renameTarget, setRenameTarget] = useState<Passkey | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Passkey | null>(null);
  // パスキーを使える環境かは、読み込み後に決める (静的に書き出した HTML と食い違わせない)。
  const [canPasskey, setCanPasskey] = useState<boolean | null>(null);
  const [bundled, setBundled] = useState(false);
  useEffect(() => {
    setCanPasskey(passkeySupported());
    setBundled(isBundledApp());
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const [nextStatus, nextPasskeys, nextLinks] = await Promise.all([
          client.fetchStatus(signal),
          client.listPasskeys(signal),
          client.sso ? client.sso.list(signal) : Promise.resolve(null),
        ]);
        setStatus(nextStatus);
        setPasskeys(nextPasskeys);
        setSsoLinks(nextLinks);
        setLoadError(false);
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof ApiError && error.status === 401) return;
        setLoadError(true);
      }
    },
    [client],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const close = () => setDialog(null);
  const twoFactorEnabled = status?.twoFactorEnabled ?? false;
  const mail = status?.mail ?? false;
  /** パスワードを持たない (IdP で作った) 利用者。 */
  const noPassword = status?.hasPassword === false && !!client.setPassword;

  async function link(provider: SsoLink) {
    if (!client.sso) return;
    setLinking(provider.id);
    try {
      // 戻り先は /oauth/sso (components/sso-callback.tsx)。
      window.location.assign(await client.sso.startLink(provider.id));
      // アプリでは外のブラウザーで開き、この画面は残る。
      if (usesAppOAuth()) setLinking(null);
    } catch (cause) {
      const message = messageOf(cause);
      if (message) showNotice(message);
      setLinking(null);
    }
  }

  return (
    <section className="flex flex-col gap-3">
      {loadError && (
        <p role="alert" className="text-destructive text-sm">
          現在の設定を読み込めませんでした。{" "}
          <button
            type="button"
            className="underline underline-offset-4"
            onClick={() => void load()}
          >
            再試行
          </button>
        </p>
      )}
      <div className="flex flex-col divide-y rounded-lg border">
        {loginName !== null && (
          <Row
            label="ログインに使う名前"
            description={`${loginName} (変更できません)`}
          />
        )}
        <Row label="名前" description={name}>
          <Button variant="outline" size="sm" onClick={() => setDialog("name")}>
            変更
          </Button>
        </Row>
        {email !== null && client.requestEmailChange && (
          <Row
            label="メールアドレス"
            description={
              status && !mail
                ? `${email} (このサーバーはメールを送信できないため、変更できません)`
                : noPassword
                  ? `${email} (パスワードを設定すると変更できます)`
                  : email
            }
          >
            <Button
              variant="outline"
              size="sm"
              disabled={!mail || noPassword}
              onClick={() => setDialog("email")}
            >
              変更
            </Button>
          </Row>
        )}
        <Row
          label="パスワード"
          badge={noPassword ? <Badge variant="secondary">未設定</Badge> : null}
          description={
            noPassword
              ? "設定すると、メールアドレスとパスワードでもログインでき、2 段階認証やメールアドレスの変更が使えるようになります。"
              : `${MIN_PASSWORD_LENGTH} 文字以上。`
          }
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDialog(noPassword ? "set-password" : "password")}
          >
            {noPassword ? "設定する" : "変更"}
          </Button>
        </Row>
        <Row
          label="2 段階認証"
          badge={
            status ? (
              <Badge variant={twoFactorEnabled ? "default" : "secondary"}>
                {twoFactorEnabled ? "有効" : "無効"}
              </Badge>
            ) : null
          }
          description={
            noPassword && !twoFactorEnabled
              ? "パスワードを設定すると使えます。パスワードに加えて、認証アプリに表示される 6 桁のコードでログインします。"
              : "パスワードに加えて、認証アプリ (Google Authenticator、1Password など) に表示される 6 桁のコードでログインします。"
          }
        >
          {twoFactorEnabled ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDialog("backup-codes")}
              >
                バックアップコードを再発行
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDialog("two-factor-disable")}
              >
                無効にする
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={!status || noPassword}
              onClick={() => setDialog("two-factor-setup")}
            >
              設定する
            </Button>
          )}
        </Row>
        <div className="flex flex-col gap-3 px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-48">
              <span className="font-medium text-sm">パスキー</span>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {canPasskey === false
                  ? bundled
                    ? "指紋・顔・PIN などでログインできます。このアプリからは登録もログインもできません。ブラウザーで Orbit を開いて使ってください。"
                    : "このブラウザーはパスキーに対応していません。"
                  : "パスワードの代わりに、端末の指紋・顔・PIN やセキュリティキーでログインします。パスキーでログインするときは、2 段階認証のコードは求められません。"}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!canPasskey}
              onClick={() => setDialog("passkey-add")}
            >
              <KeyRoundIcon />
              パスキーを追加
            </Button>
          </div>
          {passkeys && passkeys.length > 0 && (
            <ul className="flex flex-col divide-y rounded-md border">
              {passkeys.map((passkey) => (
                <li
                  key={passkey.id}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-sm">
                      {passkey.name?.trim() || "名前のないパスキー"}
                    </p>
                    <p className="truncate text-muted-foreground text-xs">
                      {passkeyDetail(passkey, dateStyle)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${passkey.name?.trim() || "パスキー"} の名前を変更`}
                    onClick={() => setRenameTarget(passkey)}
                  >
                    <PencilIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${passkey.name?.trim() || "パスキー"} を削除`}
                    onClick={() => setDeleteTarget(passkey)}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {ssoLinks && ssoLinks.length > 0 && (
          <div className="flex flex-col gap-3 px-3 py-2.5" data-sso-links>
            <div className="min-w-0">
              <span className="font-medium text-sm">
                ログインに使うサービス
              </span>
              <p className="text-muted-foreground text-xs leading-relaxed">
                結び付けると、そのサービスのアカウントで Orbit
                にログインできます (シングルサインオン)。
              </p>
            </div>
            <ul className="flex flex-col divide-y rounded-md border">
              {ssoLinks.map((provider) => (
                <li
                  key={provider.id}
                  className="flex items-center gap-2 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-medium text-sm">
                      <span className="truncate">{provider.name}</span>
                      {provider.linkedAt && (
                        <Badge className="shrink-0">結び付け済み</Badge>
                      )}
                    </p>
                    <p className="truncate text-muted-foreground text-xs">
                      {provider.linkedAt
                        ? `${formatShortDate(provider.linkedAt, dateStyle) || ""} に結び付け${provider.enabled ? "" : " ・ 管理者が無効にしています"}`
                        : "結び付けていません"}
                    </p>
                  </div>
                  {provider.linkedAt ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setUnlinkTarget(provider)}
                    >
                      解除
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={linking !== null}
                      onClick={() => void link(provider)}
                    >
                      <LinkIcon />
                      {linking === provider.id ? "移動中…" : "結び付ける"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {client.deleteAccount && (
        <div className="flex flex-col rounded-lg border" data-delete-account>
          <Row
            label="Orbit のアカウントを削除"
            description="Orbit のアカウントと、Orbit に追加したメールアカウント・カレンダー・連絡先・設定をすべて削除します。メールサーバーやカレンダーのサービスにあるメールや予定は消えません。"
          >
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              disabled={!status}
              onClick={() => setDialog("delete-account")}
            >
              <Trash2Icon />
              削除する
            </Button>
          </Row>
        </div>
      )}

      <AlertDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {unlinkTarget?.name} の結び付けを解除しますか？
            </AlertDialogTitle>
            <AlertDialogDescription>
              解除すると、{unlinkTarget?.name} のアカウントでは Orbit
              にログインできなくなります。あとから結び付け直せます。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = unlinkTarget;
                setUnlinkTarget(null);
                if (!target || !client.sso) return;
                client.sso
                  .unlink(target.id)
                  .then(() =>
                    showNotice(
                      `${target.name} の結び付けを解除しました。`,
                      "info",
                    ),
                  )
                  .catch((cause: unknown) => {
                    const message = messageOf(cause);
                    if (message) showNotice(message);
                  })
                  .finally(() => void load());
              }}
            >
              解除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <SetPasswordDialog
        open={dialog === "set-password"}
        onClose={close}
        onSet={() => void load()}
      />
      <NameDialog open={dialog === "name"} currentName={name} onClose={close} />
      {email !== null && (
        <EmailDialog
          open={dialog === "email"}
          currentEmail={email}
          onClose={close}
        />
      )}
      <PasswordDialog open={dialog === "password"} onClose={close} />
      <TwoFactorSetupDialog
        open={dialog === "two-factor-setup"}
        onClose={close}
        onEnabled={() => {
          void load();
          void refreshUser().catch(() => {});
        }}
      />
      <PasswordConfirmDialog
        open={dialog === "two-factor-disable"}
        title="2 段階認証を無効にしますか？"
        description="無効にすると、パスワードだけでログインできるようになります。バックアップコードも使えなくなります。"
        actionLabel="無効にする"
        destructive
        onClose={close}
        onConfirm={async (password) => {
          await client.disableTwoFactor(password);
          await load();
          showNotice("2 段階認証を無効にしました。", "info");
        }}
      />
      <BackupCodesDialog open={dialog === "backup-codes"} onClose={close} />
      {client.deleteAccount && (
        <DeleteOrbitAccountDialog
          open={dialog === "delete-account"}
          email={email}
          hasPassword={status?.hasPassword !== false}
          onClose={close}
        />
      )}
      <PasskeyAddDialog
        open={dialog === "passkey-add"}
        onClose={close}
        onAdded={() => void load()}
      />
      <PasskeyRenameDialog
        passkey={renameTarget}
        onClose={() => setRenameTarget(null)}
        onRenamed={() => void load()}
      />
      <PasskeyDeleteDialog
        passkey={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={() => void load()}
      />
    </section>
  );
}

function passkeyDetail(passkey: Passkey, style: DateStyle): string {
  const parts: string[] = [];
  if (passkey.createdAt) {
    const date = formatShortDate(passkey.createdAt, style);
    if (date) parts.push(`${date} に登録`);
  }
  parts.push(
    passkey.deviceType === "multiDevice"
      ? "端末の間で同期されるパスキー"
      : "この端末 (またはセキュリティキー) だけのパスキー",
  );
  return parts.join(" ・ ");
}

function Row(props: {
  label: string;
  badge?: ReactNode;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-48">
        <span className="flex items-center gap-2 font-medium text-sm">
          {props.label}
          {props.badge}
        </span>
        {props.description && (
          <p className="break-words text-muted-foreground text-xs leading-relaxed">
            {props.description}
          </p>
        )}
      </div>
      {props.children}
    </div>
  );
}

function Field(props: {
  label: string;
  children: (id: string) => ReactNode;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{props.label}</Label>
      {props.children(id)}
      {props.hint && (
        <p className="text-muted-foreground text-xs">{props.hint}</p>
      )}
    </div>
  );
}

function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-destructive text-sm">
      {children}
    </p>
  );
}

/** 開くたびに中身を作り直す (前に入力したパスワードなどを残さない) ダイアログの枠。 */
function FreshDialog(props: {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  // 閉じるアニメーションの間は中身を残し、次に開くときに作り直す。
  const [generation, setGeneration] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setGeneration((value) => value + 1);
  }
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <DialogContent key={generation}>{props.children}</DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// 名前
// ---------------------------------------------------------------------------

/** 名前の長さの上限 (サーバーと揃える)。 */
const MAX_NAME_LENGTH = 100;

function NameDialog(props: {
  open: boolean;
  currentName: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <NameForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function NameForm(props: {
  currentName: string;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [name, setName] = useState(props.currentName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = name.trim();
    if (next === "") {
      setError("名前を入力してください。");
      return;
    }
    if (next === props.currentName) {
      props.onClose();
      return;
    }
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.changeName(next);
      // 画面に出している名前 (サイドバーなど) を取り直す。
      await client.refreshUser().catch(() => {});
      props.onBusy(false);
      props.onClose();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 400
          ? "この名前は使えません。改行などを含まない、100 文字までの名前にしてください。"
          : (messageOf(cause) ?? "変更できませんでした。"),
      );
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>名前を変更</DialogTitle>
        <DialogDescription>
          Orbit
          の画面に表示される、あなたの名前です。ログインに使うメールアドレスや、メールの差出人の名前
          (メールアカウントの表示名) は変わりません。
        </DialogDescription>
      </DialogHeader>
      <Field label="名前">
        {(id) => (
          <Input
            id={id}
            autoComplete="name"
            required
            autoFocus
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "保存中…" : "保存"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// メールアドレス
// ---------------------------------------------------------------------------

function EmailDialog(props: {
  open: boolean;
  currentEmail: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <EmailForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function EmailForm(props: {
  currentEmail: string;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.requestEmailChange?.(email.trim(), password);
      setSentTo(email.trim());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
      props.onBusy(false);
    }
  }

  if (sentTo) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>確認のメールを送りました</DialogTitle>
          <DialogDescription>
            <span className="break-all font-medium text-foreground">
              {sentTo}
            </span>{" "}
            に届いたメールのリンクを開くと、変更が完了します (有効期限は 1
            時間)。リンクを開くまでは、現在のメールアドレス でログインします。
          </DialogDescription>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          ほかの利用者が使っているメールアドレスには、メールは届きません。
        </p>
        <DialogFooter>
          <Button onClick={props.onClose}>閉じる</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>メールアドレスを変更</DialogTitle>
        <DialogDescription>
          新しいメールアドレスへ確認のメールを送ります。メールのリンクを開くと変更が完了します。
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">
        現在のメールアドレス:{" "}
        <span className="break-all font-medium">{props.currentEmail}</span>
      </p>
      <Field label="新しいメールアドレス">
        {(id) => (
          <Input
            id={id}
            type="email"
            autoComplete="email"
            required
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        )}
      </Field>
      <Field label="現在のパスワード">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "送信中…" : "確認のメールを送る"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// パスワード
// ---------------------------------------------------------------------------

function PasswordDialog(props: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <PasswordForm onClose={props.onClose} onBusy={setBusy} />
    </FreshDialog>
  );
}

function PasswordForm(props: {
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const revokeId = useId();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [revoke, setRevoke] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (next !== confirm) {
      setError("確認用のパスワードが一致しません。");
      return;
    }
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.changePassword(current, next, revoke);
      showNotice(
        revoke
          ? "パスワードを変更し、ほかの端末からログアウトしました。"
          : "パスワードを変更しました。",
        "info",
      );
      props.onBusy(false);
      props.onClose();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === "INVALID_PASSWORD"
          ? "現在のパスワードが正しくありません。"
          : messageOf(cause),
      );
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>パスワードを変更</DialogTitle>
        <DialogDescription>
          現在のパスワードを確認したうえで、新しいパスワードに変更します。
        </DialogDescription>
      </DialogHeader>
      <Field label="現在のパスワード">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        )}
      </Field>
      <Field
        label="新しいパスワード"
        hint={`${MIN_PASSWORD_LENGTH} 文字以上にしてください。`}
      >
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        )}
      </Field>
      <Field label="新しいパスワード (確認)">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        )}
      </Field>
      <div className="flex items-center gap-2">
        <Checkbox
          id={revokeId}
          checked={revoke}
          onCheckedChange={(checked) => setRevoke(checked === true)}
        />
        <Label htmlFor={revokeId} className="font-normal">
          ほかの端末からログアウトする
        </Label>
      </div>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "変更中…" : "変更"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function SetPasswordDialog(props: {
  open: boolean;
  onClose: () => void;
  onSet: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <SetPasswordForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

/** パスワードを持たない利用者 (IdP で作った人) が、初めてパスワードを設定する。 */
function SetPasswordForm(props: {
  onClose: () => void;
  onSet: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (next !== confirm) {
      setError("確認用のパスワードが一致しません。");
      return;
    }
    if (!client.setPassword) return;
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.setPassword(next);
      showNotice("パスワードを設定しました。", "info");
      props.onBusy(false);
      props.onSet();
      props.onClose();
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>パスワードを設定</DialogTitle>
        <DialogDescription>
          設定すると、メールアドレスとパスワードでもログインできるようになります。
        </DialogDescription>
      </DialogHeader>
      <Field
        label="新しいパスワード"
        hint={`${MIN_PASSWORD_LENGTH} 文字以上にしてください。`}
      >
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            autoFocus
            minLength={MIN_PASSWORD_LENGTH}
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        )}
      </Field>
      <Field label="新しいパスワード (確認)">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "設定中…" : "設定"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// 2 段階認証
// ---------------------------------------------------------------------------

/** バックアップコードの一覧と、コピーのボタン。 */
function BackupCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md border bg-muted/40 p-3 font-mono text-sm">
        {codes.map((code) => (
          <li key={code} className="select-all">
            {code}
          </li>
        ))}
      </ul>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard
              ?.writeText(codes.join("\n"))
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "コピーしました" : "すべてコピー"}
        </Button>
      </div>
    </div>
  );
}

const BACKUP_CODES_NOTE =
  "認証アプリを使えないとき (スマホの紛失や機種変更など) に、コードの代わりに使えます。1 つにつき 1 回だけ使えます。パスワード管理アプリなど、安全な場所に保存してください。この画面を閉じると、二度と表示できません。";

function TwoFactorSetupDialog(props: {
  open: boolean;
  onClose: () => void;
  onEnabled: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <TwoFactorSetupForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function TwoFactorSetupForm(props: {
  onClose: () => void;
  onEnabled: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [step, setStep] = useState<"password" | "scan" | "codes">("password");
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await task();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
      props.onBusy(false);
    }
  };

  /** 認証アプリへ手で入力するための鍵 (QR コードを読めないとき)。 */
  const secret = useMemo(() => {
    if (!setup) return "";
    try {
      return new URL(setup.totpURI).searchParams.get("secret") ?? "";
    } catch {
      return "";
    }
  }, [setup]);
  const qr = useMemo(() => {
    if (!setup) return null;
    // 暗い配色でも読めるよう、白地に黒で描く。
    const svg = renderSVG(setup.totpURI, {
      border: 2,
      blackColor: "#000000",
      whiteColor: "#ffffff",
    });
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }, [setup]);

  if (step === "password") {
    return (
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            setSetup(await client.startTwoFactor(password));
            setStep("scan");
          });
        }}
      >
        <DialogHeader>
          <DialogTitle>2 段階認証を設定</DialogTitle>
          <DialogDescription>
            認証アプリ (Google Authenticator、Microsoft Authenticator、1Password
            など) を用意してください。まず、現在のパスワードを確認します。
          </DialogDescription>
        </DialogHeader>
        <Field label="現在のパスワード">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={props.onClose}
          >
            キャンセル
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "確認中…" : "次へ"}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  if (step === "scan") {
    return (
      <form
        ref={formRef}
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            try {
              await client.confirmTwoFactor(code);
            } catch (cause) {
              // 間違えたコードは消して、すぐに入れ直せるようにする。
              setCode("");
              throw cause;
            }
            props.onEnabled();
            setStep("codes");
          });
        }}
      >
        <DialogHeader>
          <DialogTitle>認証アプリに登録</DialogTitle>
          <DialogDescription>
            認証アプリで下の QR コードを読み取り、アプリに表示された 6
            桁のコードを入力してください。コードを確認するまで、2
            段階認証は有効になりません。
          </DialogDescription>
        </DialogHeader>
        {qr && (
          // biome-ignore lint/performance/noImgElement: その場で作った QR コード (data URL) を出すだけなので、画像の最適化は要らない。
          <img
            src={qr}
            alt="認証アプリで読み取る QR コード"
            className="mx-auto size-48 rounded-md border"
          />
        )}
        {secret && (
          <p className="text-muted-foreground text-xs">
            読み取れないときは、このキーを認証アプリに入力してください:{" "}
            <span className="select-all break-all font-mono text-foreground">
              {secret}
            </span>
          </p>
        )}
        <Field label="6 桁のコード">
          {(id) => (
            <TotpInput
              id={id}
              autoFocus
              value={code}
              onChange={setCode}
              onComplete={() => {
                if (!busy) formRef.current?.requestSubmit();
              }}
              invalid={error !== null}
            />
          )}
        </Field>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={props.onClose}
          >
            キャンセル
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "確認中…" : "有効にする"}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>2 段階認証を有効にしました</DialogTitle>
        <DialogDescription>
          次のバックアップコードを保存してください。{BACKUP_CODES_NOTE}
        </DialogDescription>
      </DialogHeader>
      <BackupCodes codes={setup?.backupCodes ?? []} />
      <DialogFooter>
        <Button onClick={props.onClose}>保存しました</Button>
      </DialogFooter>
    </>
  );
}

/** パスワードを確かめてから実行する操作の、確認のダイアログ。 */
function PasswordConfirmDialog(props: {
  open: boolean;
  title: string;
  description: string;
  actionLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <PasswordConfirmForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function PasswordConfirmForm(props: {
  title: string;
  description: string;
  actionLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: (password: string) => Promise<void>;
  onBusy: (busy: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await props.onConfirm(password);
      props.onBusy(false);
      props.onClose();
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription>{props.description}</DialogDescription>
      </DialogHeader>
      <Field label="現在のパスワード">
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button
          type="submit"
          variant={props.destructive ? "destructive" : "default"}
          disabled={busy}
        >
          {busy ? "処理中…" : props.actionLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Orbit のアカウントの削除
// ---------------------------------------------------------------------------

function DeleteOrbitAccountDialog(props: {
  open: boolean;
  email: string | null;
  hasPassword: boolean;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <DeleteOrbitAccountForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function DeleteOrbitAccountForm(props: {
  email: string | null;
  hasPassword: boolean;
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const confirmId = useId();
  const [password, setPassword] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client.deleteAccount || !understood) return;
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      // 成功すると、この端末もログアウトしてログイン画面に移る。
      await client.deleteAccount(props.hasPassword ? password : null);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.code === "SESSION_NOT_FRESH"
          ? "安全のため、ログインしてから 10 分以内の端末でしか削除できません。一度ログアウトし、ログインし直してからお試しください。"
          : messageOf(cause),
      );
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>Orbit のアカウントを削除しますか？</DialogTitle>
        <DialogDescription>
          {props.email ? `${props.email} の ` : ""}
          Orbit のアカウントを削除します。Orbit
          に追加したメールアカウント・カレンダー・連絡先・署名・設定はすべて削除され、元に戻せません。すべての端末からログアウトします。
        </DialogDescription>
      </DialogHeader>
      <p className="text-muted-foreground text-sm leading-relaxed">
        メールサーバーやカレンダーのサービス (Gmail、Microsoft など)
        にあるメールや予定は削除されません。Orbit
        の中だけに作ったカレンダーや連絡先は失われます。
      </p>
      {props.hasPassword ? (
        <Field label="現在のパスワード">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              required
              autoFocus
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>
      ) : (
        <p className="text-muted-foreground text-sm leading-relaxed">
          パスワードを設定していないため、ログインしてから 10
          分以内の端末でだけ削除できます。
        </p>
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id={confirmId}
          checked={understood}
          onCheckedChange={(checked) => setUnderstood(checked === true)}
        />
        <Label htmlFor={confirmId} className="font-normal">
          削除すると元に戻せないことを理解しました
        </Label>
      </div>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button
          type="submit"
          variant="destructive"
          disabled={busy || !understood}
        >
          {busy ? "削除中…" : "削除する"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function BackupCodesDialog(props: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <BackupCodesForm onClose={props.onClose} onBusy={setBusy} />
    </FreshDialog>
  );
}

function BackupCodesForm(props: {
  onClose: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>新しいバックアップコード</DialogTitle>
          <DialogDescription>
            以前のコードは使えなくなりました。{BACKUP_CODES_NOTE}
          </DialogDescription>
        </DialogHeader>
        <BackupCodes codes={codes} />
        <DialogFooter>
          <Button onClick={props.onClose}>保存しました</Button>
        </DialogFooter>
      </>
    );
  }
  return (
    <PasswordConfirmForm
      title="バックアップコードを再発行しますか？"
      description="新しいコードを 10 個発行します。以前のコードは、すべて使えなくなります。"
      actionLabel="再発行する"
      // 作り直したコードを見せるので、確認のあとも閉じない。
      onClose={() => {}}
      onConfirm={async (password) => {
        setCodes(await client.regenerateBackupCodes(password));
      }}
      onBusy={props.onBusy}
    />
  );
}

// ---------------------------------------------------------------------------
// パスキー
// ---------------------------------------------------------------------------

/** 登録するパスキーの名前の候補 (あとで見分けられるよう、端末の種類を入れる)。 */
function defaultPasskeyName(): string {
  const agent = navigator.userAgent;
  const device = /iPhone/.test(agent)
    ? "iPhone"
    : /iPad/.test(agent)
      ? "iPad"
      : /Android/.test(agent)
        ? "Android"
        : /Windows/.test(agent)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(agent)
            ? "Mac"
            : /Linux/.test(agent)
              ? "Linux"
              : "";
  return device ? `${device} のパスキー` : "パスキー";
}

function PasskeyAddDialog(props: {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <FreshDialog open={props.open} busy={busy} onClose={props.onClose}>
      <PasskeyAddForm {...props} onBusy={setBusy} />
    </FreshDialog>
  );
}

function PasskeyAddForm(props: {
  onClose: () => void;
  onAdded: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [name, setName] = useState(defaultPasskeyName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.registerPasskey(name.trim() || defaultPasskeyName());
      props.onAdded();
      showNotice("パスキーを追加しました。", "info");
      props.onBusy(false);
      props.onClose();
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>パスキーを追加</DialogTitle>
        <DialogDescription>
          「追加」を押すと、ブラウザーや端末の確認画面が表示されます。指紋・顔・PIN
          などで本人確認をすると、この端末 (またはセキュリティキー)
          にパスキーが作成されます。
        </DialogDescription>
      </DialogHeader>
      <Field
        label="名前"
        hint="あとで見分けられる名前にしてください (「自宅の PC」など)。"
      >
        {(id) => (
          <Input
            id={id}
            required
            autoFocus
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "端末の画面で確認してください…" : "追加"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PasskeyRenameDialog(props: {
  passkey: Passkey | null;
  onClose: () => void;
  onRenamed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  // 閉じるアニメーションの間も中身が消えないよう、最後のパスキーを覚えておく。
  const [shown, setShown] = useState<Passkey | null>(props.passkey);
  if (props.passkey && props.passkey !== shown) setShown(props.passkey);
  return (
    <FreshDialog
      open={props.passkey !== null}
      busy={busy}
      onClose={props.onClose}
    >
      {shown && (
        <PasskeyRenameForm
          passkey={shown}
          onClose={props.onClose}
          onRenamed={props.onRenamed}
          onBusy={setBusy}
        />
      )}
    </FreshDialog>
  );
}

function PasskeyRenameForm(props: {
  passkey: Passkey;
  onClose: () => void;
  onRenamed: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const client = useSecurityClient();
  const [name, setName] = useState(props.passkey.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setBusy(true);
    props.onBusy(true);
    try {
      await client.renamePasskey(props.passkey.id, name.trim());
      props.onRenamed();
      props.onBusy(false);
      props.onClose();
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
      props.onBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="contents">
      <DialogHeader>
        <DialogTitle>パスキーの名前を変更</DialogTitle>
        <DialogDescription>
          この画面に表示される名前だけが変わります。端末に保存されたパスキーは変わりません。
        </DialogDescription>
      </DialogHeader>
      <Field label="名前">
        {(id) => (
          <Input
            id={id}
            required
            autoFocus
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={props.onClose}
        >
          キャンセル
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "保存中…" : "保存"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function PasskeyDeleteDialog(props: {
  passkey: Passkey | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const client = useSecurityClient();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Passkey | null>(props.passkey);
  if (props.passkey && props.passkey !== shown) setShown(props.passkey);

  async function handleDelete() {
    if (!props.passkey) return;
    setDeleting(true);
    setError(null);
    try {
      await client.deletePasskey(props.passkey.id);
      props.onDeleted();
      props.onClose();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <AlertDialog
      open={props.passkey !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) {
          setError(null);
          props.onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>パスキーを削除しますか？</AlertDialogTitle>
          <AlertDialogDescription>
            「{shown?.name?.trim() || "名前のないパスキー"}
            」ではログインできなくなります。端末やパスワード管理アプリに残ったパスキーは、そちらで削除してください。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ErrorText>{error}</ErrorText>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>キャンセル</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={handleDelete}
          >
            {deleting ? "削除中…" : "削除"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
