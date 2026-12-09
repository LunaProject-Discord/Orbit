"use client";

import {
  CalendarDaysIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  InfoIcon,
  MailIcon,
  PencilIcon,
  UsersIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import {
  GoogleLogo,
  IcloudLogo,
  MicrosoftLogo,
} from "@/components/accounts/service-logos";
import {
  DEFAULT_POP_SETTINGS,
  discoverySourceLabel,
  guessServerForm,
  IncomingProtocolPicker,
  incomingProtocolLabel,
  PopNotice,
  PopOptions,
  ReceiveOnlySwitch,
  ServerFields,
  ServerSummary,
  serverFormOf,
  switchIncomingServerForm,
  toServerSettings,
} from "@/components/mail/server-settings";
import { SharedMailboxAddStep } from "@/components/mail/shared-mailbox-dialog";
import { showNotice } from "@/components/mail/toasts";
import { Button } from "@/components/ui/button";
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
import { Switch } from "@/components/ui/switch";
import {
  type Account,
  ApiError,
  createAccount,
  type DiscoveredCaldav,
  type DiscoveredSettings,
  discoverAccount,
  type IncomingProtocol,
  NetworkError,
  type OAuthProvider,
  startOAuthLogin,
} from "@/lib/api";
import { createCaldavAccount } from "@/lib/calendar/api";
import { usesAppOAuth } from "@/lib/native/oauth";

/**
 * 画面の段階。
 * - email: 名前 (任意) とメールアドレス。ここで設定を自動で探す。
 * - oauth: Google / Microsoft のアカウントと分かったとき。それぞれのログインへ進む。
 * - password: パスワード (iCloud ならアプリ用パスワード) と、見つかった設定。
 * - caldav: 1 画面目の「CalDAV サーバー」から。サーバーの URL、ユーザー名、パスワード。
 */
type Step = "email" | "oauth" | "password" | "caldav" | "shared";

/**
 * 追加の画面を開いた場所。CalDAV サーバーはカレンダーだけの方式なので、Mail から開いたときは出さない。
 * ログイン画面から戻ったときに開く場所にも使う。
 */
export type AddAccountOrigin = "mail" | "calendar" | "settings";

/** 追加できたもの。CalDAV サーバーはカレンダーだけのアカウントで、カレンダーは同期のあとに現れる。 */
export type AddedAccount =
  | { kind: "account"; account: Account }
  | { kind: "caldav"; accountId: string; merged: boolean };

/** password の段階で、見つかった設定を一覧で見せるか (review)、入力欄で見せるか (edit)。 */
type ServerPhase = "review" | "edit";

/** パスワードで追加するときの種類。 */
type PasswordKind = "icloud" | "gmail" | "generic";

const OAUTH_NAMES: Record<OAuthProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

function oauthOf(settings: DiscoveredSettings | null): OAuthProvider | null {
  if (settings?.provider === "gmail") return "google";
  if (settings?.provider === "microsoft") return "microsoft";
  return null;
}

function passwordKindOf(settings: DiscoveredSettings | null): PasswordKind {
  if (settings?.provider === "icloud") return "icloud";
  if (settings?.provider === "gmail") return "gmail";
  return "generic";
}

/** このアカウントで使うもの。 */
type Features = { mail: boolean; calendar: boolean };

/** そのサービスで使えるものは、最初からすべてオンにする。 */
const ALL_FEATURES: Features = { mail: true, calendar: true };

/** 送信サーバーにつながらないときに添える、受信専用で追加できることの案内。 */
const RECEIVE_ONLY_HINT =
  "送信サーバーにつながらない場合は「受信専用にする」をオンにすると、受信だけで追加できます。";

/** 送信 (SMTP) サーバーの確認で失敗したときのエラー (smtp_auth_failed など)。 */
function isSmtpError(error: unknown): boolean {
  return error instanceof ApiError && !!error.code?.startsWith("smtp_");
}

function messageOf(
  error: unknown,
  kind: PasswordKind,
  protocol: IncomingProtocol = "imap",
): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  if (error instanceof ApiError) {
    const body = (error.body ?? {}) as { host?: string; detail?: string };
    const detail = body.detail ? ` (${body.detail})` : "";
    switch (error.code) {
      case "auth_failed":
        return kind === "icloud"
          ? "iCloud にログインできませんでした。メールアドレスとアプリ用パスワードを確認してください (Apple Account のパスワードではログインできません)。"
          : kind === "gmail"
            ? "Gmail にログインできませんでした。Google アカウントのパスワードではなく、アプリ パスワードを入力してください。"
            : "メールサーバーにログインできませんでした。ユーザー名とパスワードを確認してください。";
      case "connection_failed":
        return kind === "icloud"
          ? `iCloud のメールサーバーに接続できませんでした。時間をおいてもう一度お試しください。${detail}`
          : `受信 (${incomingProtocolLabel(protocol)}) サーバーに接続できませんでした。サーバー、ポート番号、セキュリティを確認してください。${detail}`;
      case "smtp_auth_failed":
        return `送信 (SMTP) サーバーにログインできませんでした。「設定を編集」からユーザー名と送信サーバーの設定を確認してください。${RECEIVE_ONLY_HINT}`;
      case "smtp_connection_failed":
        return `送信 (SMTP) サーバーに接続できませんでした。「設定を編集」からサーバー、ポート番号、セキュリティを確認してください。${detail}${RECEIVE_ONLY_HINT}`;
      case "legacy_tls_required":
        return "このメールサーバーは、古い方式の TLS にしか対応していません。接続するには、下の「古い TLS のサーバーへの接続を許可する」をオンにして、もう一度「追加」を押してください。";
      case "account_exists":
        return "このメールアドレスは、同じ受信サーバーとユーザー名ですでに追加されています。";
      case "host_not_allowed":
        return `このホストには接続できません${body.host ? `: ${body.host}` : ""}。`;
      case "microsoft_not_configured":
        return "このサーバーでは Microsoft でのログインが設定されていません。サーバーの管理者に確認してください。";
      case "google_not_configured":
        return "このサーバーでは Google でのログインが設定されていません。サーバーの管理者に確認するか、「アプリ パスワードで追加する」を選んでください。";
      case "host_not_found":
        return `ホストが見つかりません${body.host ? `: ${body.host}` : ""}。ホスト名を確認してください。`;
    }
    // 送信サーバーが見つからない (smtp_host_not_found) なども、送信の設定の問題として知らせる。
    if (isSmtpError(error)) {
      return `送信 (SMTP) サーバーを確認できませんでした。「設定を編集」から送信サーバーの設定を確認してください。${detail}${RECEIVE_ONLY_HINT}`;
    }
    if (error.status === 400) {
      return "入力内容に誤りがあります。各項目を確認してください。";
    }
  }
  return "アカウントを追加できませんでした。時間をおいてもう一度お試しください。";
}

const initialForm = {
  email: "",
  displayName: "",
  username: "",
  password: "",
  imap: guessServerForm("imap", ""),
  smtp: guessServerForm("smtp", ""),
  /** 受信方式。imap の欄は、POP3 のときは POP3 サーバーを入れる。 */
  incomingProtocol: "imap" as IncomingProtocol,
  pop: DEFAULT_POP_SETTINGS,
  allowLegacyTls: false,
  /** 受信専用にする (送信サーバーを使わない)。オンなら smtp の欄は使わない。 */
  receiveOnly: false,
  /** CalDAV サーバーの URL。 */
  caldavUrl: "",
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (added: AddedAccount) => void;
  /** 開いた場所。省くと Mail。 */
  origin?: AddAccountOrigin;
};

/** ログイン画面から戻ったときに開くパス。Mail は省いて、今までどおり受信トレイへ戻す。 */
function returnPathOf(origin: AddAccountOrigin): string | undefined {
  if (origin === "calendar") return "/calendar";
  if (origin === "settings") return window.location.pathname;
  return undefined;
}

export function AddAccountDialog({
  open,
  onOpenChange,
  onCreated,
  origin = "mail",
}: Props) {
  const id = useId();
  const [step, setStep] = useState<Step>("email");
  const [form, setForm] = useState(initialForm);
  const [phase, setPhase] = useState<ServerPhase>("review");
  /** 自動で見つかった設定。見つからなければ null。 */
  const [discovered, setDiscovered] = useState<DiscoveredSettings | null>(null);
  const [discovering, setDiscovering] = useState(false);
  /** 設定を探したメールアドレス。同じアドレスのまま進んだら、手直しした設定を残す。 */
  const [discoveredFor, setDiscoveredFor] = useState<string | null>(null);
  /** 一般のメールサーバーで、同じドメインに見つかった CalDAV のサーバー。 */
  const [caldavFound, setCaldavFound] = useState<DiscoveredCaldav | null>(null);
  /** Google / Microsoft のアカウントでも、パスワードで追加することにした。 */
  const [passwordInstead, setPasswordInstead] = useState(false);
  /** 1 画面目の「iCloud」から進んだ。アドレスから見分けずに iCloud として追加する。 */
  const [icloudChosen, setIcloudChosen] = useState(false);
  /** このアカウントで使うもの (追加の途中で選ぶ)。 */
  const [features, setFeatures] = useState<Features>(ALL_FEATURES);
  /** iCloud: Apple ID がメールアドレスと違うときの欄を開いている。 */
  const [appleIdOpen, setAppleIdOpen] = useState(false);
  const [appleId, setAppleId] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** 古い TLS のサーバーだと分かったときだけ、許可のスイッチを出す。 */
  const [legacyTlsOffered, setLegacyTlsOffered] = useState(false);
  /** 送信サーバーの確認で失敗したら、見つかった設定の一覧でも「受信専用にする」を出す。 */
  const [smtpFailed, setSmtpFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** ログイン画面へ移動中のサービス。 */
  const [redirecting, setRedirecting] = useState<OAuthProvider | null>(null);
  const busy = submitting || discovering || redirecting !== null;
  const email = form.email.trim();
  const displayName = form.displayName.trim();
  const oauth = oauthOf(discovered);
  const kind: PasswordKind = icloudChosen
    ? "icloud"
    : passwordKindOf(discovered);
  const showCaldav = origin !== "mail";
  /** iCloud カレンダーにログインする Apple ID (欄を開いて入れたときだけ、アドレスと別にする)。 */
  const icloudAppleId =
    appleIdOpen && appleId.trim() !== "" ? appleId.trim() : email;
  const appleIdDiffers = icloudAppleId.toLowerCase() !== email.toLowerCase();

  async function handleOAuth(provider: OAuthProvider, withEmail = true) {
    setError(null);
    setRedirecting(provider);
    try {
      // ログイン画面へ移動する。ログイン後は /oauth/google などに戻ってくる。
      // オンにしたものの権限だけを求める (カレンダーの権限を同意画面で外されたらメールだけで追加)。
      window.location.assign(
        await startOAuthLogin(provider, undefined, {
          ...(withEmail ? { email, displayName } : {}),
          calendar: features.calendar,
          ...(features.mail ? {} : { mail: false }),
          ...(returnPathOf(origin) ? { returnTo: returnPathOf(origin) } : {}),
        }),
      );
      // スマホアプリとデスクトップ版では、ログイン画面はアプリの外のブラウザーで開き、この画面は残る。
      // ログインをやめて戻ってきたときに、もう一度押せるようにしておく。
      if (usesAppOAuth()) setRedirecting(null);
    } catch (cause) {
      setError(messageOf(cause, kind, form.incomingProtocol));
      setRedirecting(null);
    }
  }

  const set = <K extends keyof typeof initialForm>(
    key: K,
    value: (typeof initialForm)[K],
  ) => setForm((current) => ({ ...current, [key]: value }));

  function reset() {
    setStep("email");
    setForm(initialForm);
    setPhase("review");
    setDiscovered(null);
    setDiscoveredFor(null);
    setCaldavFound(null);
    setPasswordInstead(false);
    setIcloudChosen(false);
    setFeatures(ALL_FEATURES);
    setAppleIdOpen(false);
    setAppleId("");
    setLegacyTlsOffered(false);
    setSmtpFailed(false);
    setError(null);
  }

  function back() {
    if (busy) return;
    setError(null);
    setLegacyTlsOffered(false);
    // Google / Microsoft のアカウントでパスワードを選んだあとは、ログインの案内へ戻る。
    if (step === "password" && oauth && passwordInstead) {
      setPasswordInstead(false);
      setStep("oauth");
      return;
    }
    setIcloudChosen(false);
    setStep("email");
  }

  /** 1 画面目の「iCloud」。入力したアドレスはそのまま使い、アプリ用パスワードの画面へ進む。 */
  function chooseIcloud() {
    if (busy) return;
    setError(null);
    setIcloudChosen(true);
    setFeatures(ALL_FEATURES);
    setForm((current) => ({ ...current, password: "" }));
    setStep("password");
  }

  /** 1 画面目の「CalDAV サーバー」。 */
  /** 1 画面目の「共有メールボックス」。 */
  function chooseShared() {
    setError(null);
    setStep("shared");
  }

  function chooseCaldav() {
    if (busy) return;
    setError(null);
    setForm((current) => ({
      ...current,
      username: current.email.trim(),
      password: "",
    }));
    setStep("caldav");
  }

  function handleOpenChange(next: boolean) {
    if (busy) return;
    if (!next) reset();
    onOpenChange(next);
  }

  /** 見つかった設定に合わせて、次の段階へ進む。 */
  function proceed(found: DiscoveredSettings | null) {
    if (oauthOf(found) && !passwordInstead) {
      setStep("oauth");
      return;
    }
    setPhase(found ? "review" : "edit");
    setStep("password");
  }

  /** メールアドレスのドメインから設定を探す。 */
  async function discover() {
    if (discoveredFor === email) {
      proceed(discovered);
      return;
    }
    setDiscovering(true);
    let found: DiscoveredSettings | null = null;
    let caldav: DiscoveredCaldav | null = null;
    try {
      ({ settings: found, caldav } = await discoverAccount(email));
    } catch (cause) {
      // 探せなくても、手で入力すれば追加できる。オフラインのときだけ知らせる。
      if (cause instanceof NetworkError) {
        setError(messageOf(cause, "generic"));
        setDiscovering(false);
        return;
      }
    }
    setDiscovering(false);
    setDiscovered(found);
    setDiscoveredFor(email);
    setCaldavFound(oauthOf(found) ? null : caldav);
    setPasswordInstead(false);
    setFeatures(ALL_FEATURES);
    setLegacyTlsOffered(false);
    setSmtpFailed(false);
    setForm((current) => ({
      ...current,
      username: found?.imap.username ?? email,
      imap: found ? serverFormOf(found.imap) : guessServerForm("imap", email),
      smtp: found ? serverFormOf(found.smtp) : guessServerForm("smtp", email),
      // IMAP が見つからず POP3 だけが見つかったドメインでは、POP3 を選んでおく。
      incomingProtocol: found?.incomingProtocol ?? "imap",
      pop: DEFAULT_POP_SETTINGS,
      allowLegacyTls: false,
      receiveOnly: false,
    }));
    if (oauthOf(found)) {
      setStep("oauth");
    } else {
      setPhase(found ? "review" : "edit");
      setStep("password");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (step === "email") {
      await discover();
      return;
    }
    if (step === "caldav") {
      setSubmitting(true);
      try {
        const { accountId, merged } = await createCaldavAccount({
          provider: "generic",
          url: form.caldavUrl.trim(),
          username: form.username.trim(),
          password: form.password,
          ...(displayName ? { displayName } : {}),
        });
        setSubmitting(false);
        reset();
        onCreated({ kind: "caldav", accountId, merged });
        onOpenChange(false);
      } catch (cause) {
        setError(caldavMessageOf(cause));
        setSubmitting(false);
      }
      return;
    }
    if (step !== "password") return;
    if (kind === "icloud") {
      await submitIcloud();
      return;
    }
    const withCaldav = caldavFound !== null && features.calendar;
    setSubmitting(true);
    if (caldavFound && !features.mail) {
      // メールをオフにしたら、見つかった CalDAV のカレンダーだけのアカウントにする。
      try {
        const { accountId, merged } = await createCaldavAccount({
          provider: "generic",
          url: caldavFound.url,
          username: form.username.trim() || email,
          password: form.password,
          email,
          ...(displayName ? { displayName } : {}),
        });
        setSubmitting(false);
        reset();
        onCreated({ kind: "caldav", accountId, merged });
        onOpenChange(false);
      } catch (cause) {
        setError(caldavMessageOf(cause));
        setSubmitting(false);
      }
      return;
    }
    try {
      const common = { email, ...(displayName ? { displayName } : {}) };
      const account = await createAccount({
        ...common,
        provider: "generic",
        imap: toServerSettings(form.imap),
        // 受信専用なら null を送る。送信サーバーは確かめずに追加される。
        smtp: form.receiveOnly ? null : toServerSettings(form.smtp),
        username: form.username.trim() || email,
        // Google のアプリ パスワードも 4 文字ごとの空白入りで表示される。
        password:
          kind === "gmail" ? form.password.replace(/\s+/g, "") : form.password,
        // IMAP は省略したときの値なので、POP3 のときだけ送る。
        ...(form.incomingProtocol === "pop3"
          ? { incomingProtocol: "pop3" as const, pop: form.pop }
          : {}),
        ...(legacyTlsOffered && form.allowLegacyTls
          ? { allowLegacyTls: true }
          : {}),
        ...(withCaldav ? { caldavUrl: caldavFound.url } : {}),
      });
      setSubmitting(false);
      reset();
      onCreated({ kind: "account", account });
      onOpenChange(false);
      // CalDAV に入れなくてもメールは追加する。カレンダーは設定からあとでオンにできる。
      if (withCaldav && !account.calendarEnabled) {
        showNotice(
          "メールは追加しましたが、カレンダー (CalDAV) にはログインできませんでした。設定の「このアカウントで使うもの」からもう一度お試しください。",
        );
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "legacy_tls_required") {
        setLegacyTlsOffered(true);
      }
      if (isSmtpError(cause)) setSmtpFailed(true);
      setError(messageOf(cause, kind, form.incomingProtocol));
      setSubmitting(false);
    }
  }

  /**
   * iCloud を追加する。メールがオフならカレンダーだけのアカウント (CalDAV) にする。
   * Apple ID がアドレスと違うときは、メールはアドレスで、カレンダーは Apple ID で入る
   * (アカウントのユーザー名は 1 つなので、カレンダーは別のアカウントになる)。
   */
  async function submitIcloud() {
    // アプリ用パスワードは 4 文字ごとにハイフンで区切って表示される。
    // 空白を入れて書き写しても通るよう、空白だけ取り除く。
    const password = form.password.replace(/\s+/g, "");
    setSubmitting(true);
    try {
      if (!features.mail) {
        const { accountId, merged } = await createCaldavAccount({
          provider: "icloud",
          appleId: icloudAppleId,
          password,
          ...(displayName ? { displayName } : {}),
        });
        setSubmitting(false);
        reset();
        onCreated({ kind: "caldav", accountId, merged });
        onOpenChange(false);
        return;
      }
      const account = await createAccount({
        email,
        ...(displayName ? { displayName } : {}),
        provider: "icloud",
        password,
        ...(!features.calendar || appleIdDiffers ? { calendar: false } : {}),
      });
      const separateCalendar = features.calendar && appleIdDiffers;
      const calendarAppleId = icloudAppleId;
      setSubmitting(false);
      reset();
      onCreated({ kind: "account", account });
      onOpenChange(false);
      if (separateCalendar) {
        createCaldavAccount({
          provider: "icloud",
          appleId: calendarAppleId,
          password,
        })
          .then(({ accountId, merged }) =>
            onCreated({ kind: "caldav", accountId, merged }),
          )
          .catch(() =>
            showNotice(
              "メールは追加しましたが、iCloud カレンダーにはログインできませんでした。Apple ID とアプリ用パスワードを確かめて、カレンダーの「アカウントを追加」からもう一度お試しください。",
            ),
          );
      }
    } catch (cause) {
      setError(
        features.mail ? messageOf(cause, "icloud") : caldavMessageOf(cause),
      );
      setSubmitting(false);
    }
  }

  /** そのサービスで使えるもの。2 つ以上あるときだけ、スイッチで選んでもらう。 */
  const featureRows: FeatureRow[] =
    step === "oauth" && oauth
      ? [
          {
            key: "mail",
            label: "メール",
            sub: oauth === "google" ? "Gmail" : "Outlook",
          },
          {
            key: "calendar",
            label: "カレンダー",
            sub: oauth === "google" ? "Google カレンダー" : "Outlook の予定表",
          },
        ]
      : step === "password" && kind === "icloud"
        ? [
            { key: "mail", label: "メール", sub: "iCloud メール" },
            { key: "calendar", label: "カレンダー", sub: "iCloud カレンダー" },
          ]
        : step === "password" && kind === "generic" && caldavFound
          ? [
              {
                key: "mail",
                label: "メール",
                sub:
                  form.incomingProtocol === "pop3"
                    ? "POP3 と SMTP"
                    : "IMAP と SMTP",
              },
              {
                key: "calendar",
                label: "カレンダー",
                sub: `CalDAV (${caldavFound.host}) が見つかりました`,
              },
            ]
          : [];

  const featureSwitches = featureRows.length > 1 && (
    <FeatureSwitches
      rows={featureRows}
      value={features}
      disabled={busy}
      onChange={setFeatures}
    />
  );

  const alert = error && (
    <p role="alert" className="text-destructive text-sm">
      {error}
    </p>
  );

  /**
   * 2 段階目以降で、入力したアドレスを見せる。変えるときは「戻る」で 1 画面目へ戻る。
   * 1 画面目の「iCloud」から進んだときは、アドレスをここで入れられるようにする。
   */
  const addressBar =
    icloudChosen && step === "password" ? (
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-icloud-email`}>メールアドレス</Label>
        <Input
          id={`${id}-icloud-email`}
          type="email"
          required
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@icloud.com"
          value={form.email}
          onChange={(event) => set("email", event.target.value)}
        />
      </div>
    ) : (
      <div className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-sm">{email}</p>
          {displayName && (
            <p className="truncate text-muted-foreground text-xs">
              {displayName}
            </p>
          )}
        </div>
      </div>
    );

  const title =
    step === "oauth" && oauth
      ? `${OAUTH_NAMES[oauth]} のアカウントを追加`
      : step === "password" && kind === "icloud"
        ? "iCloud のアカウントを追加"
        : step === "password" && kind === "gmail"
          ? "Gmail をアプリ パスワードで追加"
          : step === "caldav"
            ? "CalDAV サーバーを追加"
            : step === "shared"
              ? "共有メールボックスを追加"
              : "アカウントを追加";
  const description =
    step === "email"
      ? "名前とメールアドレスを入力してください。アドレスに合わせて、ログイン方法と、使えるもの (メール、カレンダー) を自動で選びます。"
      : step === "shared"
        ? "Microsoft 365 の共有メールボックスを、アクセス権のあるアカウントの権限で追加します。パスワードは要りません。"
        : step === "caldav"
          ? "カレンダーのサーバーの URL と、ログインに使うユーザー名、パスワードを入力してください。予定の変更はサーバーにも反映されます。"
          : step === "oauth"
            ? "このアドレスは、パスワードの代わりにサービスのログイン画面で追加します。"
            : kind === "icloud"
              ? "このアプリ専用に作ったアプリ用パスワードを入力してください。"
              : form.receiveOnly
                ? "パスワードを入力してください。受信サーバーへ接続できるかを確認してから、受信専用で追加します。"
                : "パスワードを入力してください。受信と送信のサーバーへ接続できるかを確認してから追加します。";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* スマホ幅では下から出るシートにする (中身が長いときはシートの中で動かす)。 */}
      <DialogContent
        showCloseButton={false}
        sheet
        className="flex flex-col gap-5 max-sm:[--sheet-max-height:92dvh] max-sm:[--sheet-pad:1rem] sm:max-w-[560px]"
      >
        <DialogHeader>
          <DialogTitle className="font-semibold text-lg">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {step === "shared" && (
          <SharedMailboxAddStep
            initialName={form.displayName.trim()}
            returnTo={returnPathOf(origin)}
            onBack={back}
            onAdded={(account) => {
              reset();
              onCreated({ kind: "account", account });
              onOpenChange(false);
            }}
            onRedirected={() => handleOpenChange(false)}
          />
        )}
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-5"
          hidden={step === "shared"}
        >
          {step === "email" && (
            <>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-display-name`}>名前 (任意)</Label>
                  <Input
                    id={`${id}-display-name`}
                    maxLength={200}
                    autoComplete="off"
                    placeholder="仕事、個人 など"
                    value={form.displayName}
                    onChange={(event) => set("displayName", event.target.value)}
                  />
                  <p className="text-muted-foreground text-xs">
                    アカウントの一覧に出す名前です。あとから設定で変えられます。
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-email`}>メールアドレス</Label>
                  <Input
                    id={`${id}-email`}
                    type="email"
                    required
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="name@example.com"
                    value={form.email}
                    onChange={(event) => set("email", event.target.value)}
                  />
                </div>
              </div>
              {alert}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleOpenChange(false)}
                >
                  キャンセル
                </Button>
                <Button type="submit" disabled={busy}>
                  {discovering ? "設定を探しています…" : "続ける"}
                </Button>
              </DialogFooter>
              <ServiceButtons
                busy={busy}
                onGoogle={() => void handleOAuth("google", false)}
                onMicrosoft={() => void handleOAuth("microsoft", false)}
                onIcloud={chooseIcloud}
                more={[
                  // 共有メールボックスはメールだけなので、カレンダーからは出さない。
                  ...(origin !== "calendar"
                    ? [
                        {
                          key: "shared",
                          icon: (
                            <UsersIcon
                              className="size-5 text-muted-foreground sm:size-4"
                              aria-hidden="true"
                            />
                          ),
                          label: "Microsoft 365 の共有メールボックス",
                          onClick: chooseShared,
                        },
                      ]
                    : []),
                  ...(showCaldav
                    ? [
                        {
                          key: "caldav",
                          icon: (
                            <CalendarDaysIcon
                              className="size-5 text-muted-foreground sm:size-4"
                              aria-hidden="true"
                            />
                          ),
                          label: "CalDAV サーバー",
                          onClick: chooseCaldav,
                        },
                      ]
                    : []),
                ]}
              />
            </>
          )}

          {step === "oauth" && oauth && (
            <>
              {addressBar}
              {featureSwitches}
              <p className="text-muted-foreground text-sm leading-relaxed">
                {OAUTH_NAMES[oauth]} のログイン画面でログインし、オンにしたもの
                (メール、カレンダー) へのアクセスを許可してください。
              </p>
              {alert}
              {/* ログインのボタンは、ほかの画面の「追加」と同じ右下に置く。 */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={busy}
                  className="order-last px-0 sm:order-none"
                  onClick={() => {
                    setError(null);
                    setPasswordInstead(true);
                    setPhase("review");
                    setStep("password");
                  }}
                >
                  {oauth === "google"
                    ? "アプリ パスワードで追加する"
                    : "パスワード (IMAP) で追加する"}
                </Button>
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={back}
                  >
                    <ChevronLeftIcon data-icon="inline-start" />
                    戻る
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleOAuth(oauth)}
                  >
                    {redirecting
                      ? "ログイン画面へ移動中…"
                      : `${OAUTH_NAMES[oauth]} でログイン`}
                  </Button>
                </DialogFooter>
              </div>
            </>
          )}

          {step === "password" && (
            <>
              {addressBar}
              {kind === "generic" && !oauth && (
                <DiscoveryNotice discovered={discovered} />
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-password`}>
                  {kind === "icloud"
                    ? "アプリ用パスワード"
                    : kind === "gmail"
                      ? "アプリ パスワード"
                      : "パスワード"}
                </Label>
                <Input
                  id={`${id}-password`}
                  type="password"
                  required
                  autoComplete={kind === "generic" ? "current-password" : "off"}
                  placeholder={
                    kind === "icloud"
                      ? "xxxx-xxxx-xxxx-xxxx"
                      : kind === "gmail"
                        ? "xxxx xxxx xxxx xxxx"
                        : undefined
                  }
                  value={form.password}
                  onChange={(event) => set("password", event.target.value)}
                />
                {kind === "icloud" && (
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    Apple Account のパスワードではログインできません。
                    <a
                      href="https://account.apple.com/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground underline underline-offset-2"
                    >
                      account.apple.com
                    </a>{" "}
                    にサインインし、「サインインとセキュリティ」の「アプリ用パスワード」で作成してください
                    (2 ファクタ認証が必要です)。
                  </p>
                )}
                {kind === "icloud" && (
                  <div className="flex flex-col gap-2">
                    <div>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="px-0"
                        aria-expanded={appleIdOpen}
                        onClick={() => setAppleIdOpen((current) => !current)}
                      >
                        {appleIdOpen ? (
                          <ChevronDownIcon data-icon="inline-start" />
                        ) : (
                          <ChevronRightIcon data-icon="inline-start" />
                        )}
                        Apple ID がこのアドレスと違う
                      </Button>
                    </div>
                    {appleIdOpen && (
                      <div className="flex flex-col gap-2">
                        <Label htmlFor={`${id}-apple-id`}>Apple ID</Label>
                        <Input
                          id={`${id}-apple-id`}
                          type="email"
                          autoComplete="username"
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="Apple ID (メールアドレス)"
                          value={appleId}
                          onChange={(event) => setAppleId(event.target.value)}
                        />
                        <p className="text-muted-foreground text-xs leading-relaxed">
                          iCloud
                          カレンダーへのログインに使います。メールとは別のアカウントとして追加します。
                        </p>
                      </div>
                    )}
                  </div>
                )}
                {kind === "gmail" && (
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    Google アカウントのパスワードではログインできません。
                    <a
                      href="https://myaccount.google.com/apppasswords"
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground underline underline-offset-2"
                    >
                      myaccount.google.com/apppasswords
                    </a>{" "}
                    でアプリ パスワードを作成してください (2
                    段階認証プロセスが必要です)。
                  </p>
                )}
              </div>

              {kind !== "icloud" && features.mail && phase === "review" && (
                <div className="flex flex-col gap-2">
                  <ServerSummary
                    imap={form.imap}
                    smtp={form.receiveOnly ? null : form.smtp}
                    incomingProtocol={form.incomingProtocol}
                    username={form.username}
                    auth={{ imap: "password", smtp: "password" }}
                  />
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={busy}
                      onClick={() => setPhase("edit")}
                    >
                      <PencilIcon data-icon="inline-start" />
                      設定を編集
                    </Button>
                  </div>
                  {(smtpFailed || form.receiveOnly) && (
                    <ReceiveOnlySwitch
                      checked={form.receiveOnly}
                      onCheckedChange={(checked) => set("receiveOnly", checked)}
                      disabled={busy}
                    />
                  )}
                  {form.incomingProtocol === "pop3" && (
                    <>
                      <PopNotice />
                      <PopOptions
                        value={form.pop}
                        onChange={(value) => set("pop", value)}
                        disabled={busy}
                      />
                    </>
                  )}
                </div>
              )}

              {featureSwitches}

              {kind !== "icloud" && features.mail && phase === "edit" && (
                <>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`${id}-username`}>ユーザー名</Label>
                    <Input
                      id={`${id}-username`}
                      required
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={form.username}
                      onChange={(event) => set("username", event.target.value)}
                    />
                  </div>
                  <IncomingProtocolPicker
                    value={form.incomingProtocol}
                    onChange={(next) =>
                      setForm((current) => ({
                        ...current,
                        incomingProtocol: next,
                        // 手で変えていなければ、ポート番号とホスト名を新しい方式に合わせる。
                        imap: switchIncomingServerForm(
                          current.imap,
                          current.incomingProtocol,
                          next,
                          email,
                        ),
                      }))
                    }
                    disabled={busy}
                  />
                  <ServerFields
                    idPrefix={`${id}-imap`}
                    kind="imap"
                    protocol={form.incomingProtocol}
                    value={form.imap}
                    onChange={(value) => set("imap", value)}
                    disabled={busy}
                  />
                  {form.incomingProtocol === "pop3" && (
                    <PopOptions
                      value={form.pop}
                      onChange={(value) => set("pop", value)}
                      disabled={busy}
                    />
                  )}
                  <ReceiveOnlySwitch
                    checked={form.receiveOnly}
                    onCheckedChange={(checked) => set("receiveOnly", checked)}
                    disabled={busy}
                  />
                  {/* 受信専用のときは、送信サーバーの欄を隠す (入力した値は残しておく)。 */}
                  {!form.receiveOnly && (
                    <ServerFields
                      idPrefix={`${id}-smtp`}
                      kind="smtp"
                      value={form.smtp}
                      onChange={(value) => set("smtp", value)}
                      disabled={busy}
                    />
                  )}
                </>
              )}
              {alert}
              {legacyTlsOffered && (
                <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="min-w-0 flex-1">
                    <p id={`${id}-legacy-tls`} className="font-medium text-sm">
                      古い TLS のサーバーへの接続を許可する
                    </p>
                    <p className="mt-1 text-muted-foreground text-xs leading-relaxed">
                      安全な再ネゴシエーション (RFC 5746)
                      に対応していないサーバーへ接続します。通信は暗号化され、証明書も確認しますが、通信経路に割り込める相手に内容を差し込まれるおそれが残ります。このアカウントの接続にだけ適用され、あとから設定で変えられます。
                    </p>
                  </div>
                  <Switch
                    aria-labelledby={`${id}-legacy-tls`}
                    checked={form.allowLegacyTls}
                    onCheckedChange={(checked) =>
                      set("allowLegacyTls", checked)
                    }
                  />
                </div>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={back}
                >
                  <ChevronLeftIcon data-icon="inline-start" />
                  戻る
                </Button>
                <Button type="submit" disabled={busy}>
                  {submitting ? "接続を確認中…" : "追加"}
                </Button>
              </DialogFooter>
            </>
          )}

          {step === "caldav" && (
            <>
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-caldav-name`}>名前 (任意)</Label>
                  <Input
                    id={`${id}-caldav-name`}
                    maxLength={200}
                    autoComplete="off"
                    placeholder="仕事、個人 など"
                    value={form.displayName}
                    onChange={(event) => set("displayName", event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-caldav-url`}>サーバーの URL</Label>
                  <Input
                    id={`${id}-caldav-url`}
                    required
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={2000}
                    placeholder="https://dav.example.com/"
                    value={form.caldavUrl}
                    onChange={(event) => set("caldavUrl", event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-caldav-username`}>ユーザー名</Label>
                  <Input
                    id={`${id}-caldav-username`}
                    required
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={320}
                    value={form.username}
                    onChange={(event) => set("username", event.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-caldav-password`}>パスワード</Label>
                  <Input
                    id={`${id}-caldav-password`}
                    type="password"
                    required
                    autoComplete="current-password"
                    maxLength={1024}
                    value={form.password}
                    onChange={(event) => set("password", event.target.value)}
                  />
                </div>
              </div>
              {alert}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={back}
                >
                  <ChevronLeftIcon data-icon="inline-start" />
                  戻る
                </Button>
                <Button type="submit" disabled={busy}>
                  {submitting ? "接続を確認中…" : "追加"}
                </Button>
              </DialogFooter>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

type FeatureRow = {
  key: keyof Features;
  label: string;
  sub: string;
  /** オンのまま変えられない。 */
  locked?: boolean;
};

/**
 * 「このアカウントで使うもの」のスイッチ。最後の 1 つはオフにできない
 * (どちらも使わないなら、追加しないでもらう)。
 */
function FeatureSwitches({
  rows,
  value,
  disabled,
  onChange,
}: {
  rows: FeatureRow[];
  value: Features;
  disabled: boolean;
  onChange: (next: Features) => void;
}) {
  const id = useId();
  const onCount = rows.filter((row) => value[row.key]).length;
  return (
    <div className="flex flex-col gap-2">
      <p id={`${id}-heading`} className="font-medium text-sm">
        このアカウントで使うもの
      </p>
      <fieldset
        aria-labelledby={`${id}-heading`}
        className="flex min-w-0 flex-col divide-y rounded-lg border"
      >
        {rows.map((row) => {
          const Icon = row.key === "mail" ? MailIcon : CalendarDaysIcon;
          const checked = value[row.key];
          return (
            <div key={row.key} className="flex items-center gap-3 px-3 py-2.5">
              <Icon
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 leading-tight">
                <p id={`${id}-${row.key}`} className="font-medium text-sm">
                  {row.label}
                </p>
                <p className="mt-0.5 text-muted-foreground text-xs">
                  {row.sub}
                </p>
              </div>
              <Switch
                aria-labelledby={`${id}-${row.key}`}
                checked={checked}
                disabled={
                  disabled || row.locked === true || (checked && onCount <= 1)
                }
                onCheckedChange={(next) =>
                  onChange({ ...value, [row.key]: next })
                }
              />
            </div>
          );
        })}
      </fieldset>
      <p className="text-muted-foreground text-xs">
        あとから設定のアカウントで変えられます。
      </p>
    </div>
  );
}

/** CalDAV サーバーを追加できなかったときの文。サーバーが理由 (body.message) を返せばそれを出す。 */
function caldavMessageOf(error: unknown): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  if (error instanceof ApiError) {
    const body = (error.body ?? {}) as { message?: string };
    if (body.message) return body.message;
  }
  return "CalDAV サーバーを追加できませんでした。時間をおいてもう一度お試しください。";
}

type MoreService = {
  key: string;
  icon: ReactNode;
  label: string;
  onClick: () => void;
};

/**
 * 1 画面目の下の、サービスを選んで追加するボタン。
 * 1 行目は Google / Microsoft / iCloud (広い画面ではアイコンと文字の二段重ね)。
 * その下に、アプリごとに要る方式 (CalDAV サーバーなど) を並べる。スマホ幅では 1 行に 1 つ。
 */
function ServiceButtons({
  busy,
  onGoogle,
  onMicrosoft,
  onIcloud,
  more,
}: {
  busy: boolean;
  onGoogle: () => void;
  onMicrosoft: () => void;
  onIcloud: () => void;
  more: MoreService[];
}) {
  const services = [
    { key: "google", Logo: GoogleLogo, label: "Google", onClick: onGoogle },
    {
      key: "microsoft",
      Logo: MicrosoftLogo,
      label: "Microsoft",
      onClick: onMicrosoft,
    },
    { key: "icloud", Logo: IcloudLogo, label: "iCloud", onClick: onIcloud },
  ];
  return (
    <>
      <div className="flex items-center gap-3 text-muted-foreground text-xs">
        <span className="h-px flex-1 bg-border" />
        または、サービスを選んで追加
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {services.map((service) => (
          <Button
            key={service.key}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={service.onClick}
            className="h-11 gap-2 px-2 sm:h-auto sm:flex-col sm:gap-2.5 sm:py-4"
          >
            <service.Logo className="size-5 sm:size-8" />
            {service.label}
          </Button>
        ))}
        {more.length > 0 && (
          <div className="flex flex-col gap-2 sm:col-span-3 sm:flex-row sm:flex-wrap">
            {more.map((service) => (
              <Button
                key={service.key}
                type="button"
                variant="outline"
                disabled={busy}
                onClick={service.onClick}
                className="h-11 gap-2 px-2 sm:flex-1 sm:basis-[30%]"
              >
                {service.icon}
                {service.label}
              </Button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** 設定が見つかったかどうかの案内。 */
function DiscoveryNotice({
  discovered,
}: {
  discovered: DiscoveredSettings | null;
}) {
  if (!discovered) {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        <InfoIcon
          className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400"
          aria-hidden="true"
        />
        <span>
          アカウント設定を自動では見つけられませんでした。メールサービスの案内を見て、受信と送信のサーバーを入力してください。
        </span>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <output className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
        <CircleCheckIcon
          className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
          aria-hidden="true"
        />
        <span className="min-w-0">
          アカウント設定が自動的に見つかりました。
          <span className="block text-muted-foreground text-xs">
            見つけた場所: {discoverySourceLabel(discovered.source)}
          </span>
        </span>
      </output>
      {discovered.incomingProtocol === "pop3" && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          このメールサービスでは IMAP の設定が見つからなかったため、POP3
          で受信します。
        </p>
      )}
      {discovered.imap.auth === "oauth2" && (
        <p className="text-muted-foreground text-xs leading-relaxed">
          このメールサービスは OAuth2
          でのログインを求めています。パスワードでは接続できない場合があります。
        </p>
      )}
    </div>
  );
}
