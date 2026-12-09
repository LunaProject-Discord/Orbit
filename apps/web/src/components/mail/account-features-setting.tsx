"use client";

import { CalendarDaysIcon, CircleAlertIcon, MailIcon } from "lucide-react";
import { useId, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import {
  type Account,
  ApiError,
  calendarOAuthProviderOf,
  enableIcloudCalendar,
  hasCaldavSource,
  type OAuthProvider,
  startOAuthLogin,
  updateAccountFeatures,
  usesIcloudCalendar,
} from "@/lib/api";
import { usesAppOAuth } from "@/lib/native/oauth";
import { accountSettingsPath } from "@/lib/settings-route";

const PROVIDER_NAMES: Record<OAuthProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

/** メールのサービスの呼び方 (説明の文に使う)。 */
function mailServiceOf(account: Account): string {
  if (account.protocol === "graph") return "Outlook";
  if (account.provider === "gmail") return "Gmail";
  if (account.provider === "icloud") return "iCloud メール";
  return "このアカウント";
}

/**
 * 設定のアカウントの「このアカウントで使うもの」(メール、カレンダー)。
 * 両方をオフにはできない (最後の 1 つのスイッチは押せない。使わないならアカウントを削除してもらう)。
 * メールをオフにしたアカウントは、メールの画面に出さない。取り込んだメールは消さない。
 *
 * カレンダーの権限が無い Google / Microsoft のアカウントでオンにすると、サーバーが
 * 409 consent_required を返す。そのときは確かめてから、カレンダーの権限を足したログイン画面へ移る。
 * 戻ってきたときの知らせ (許可されなかった場合) は、OAuth の戻り先のページ (oauth-callback) で出す。
 * iCloud のメールのアカウントは、保存済みのアプリ用パスワードで iCloud カレンダー (CalDAV) に
 * 入れるかをサーバーが確かめてからオンにする。
 * カレンダーの仕組みが無いアカウント (一般の IMAP や POP3) では、使えない理由を添えて切り替えを止める。
 */
export function AccountFeaturesSetting({
  account,
  onUpdated,
}: {
  account: Account;
  onUpdated: (account: Account) => void;
}) {
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 権限 (メールかカレンダー) を足すためにログインし直すかの確認を出している。 */
  const [confirming, setConfirming] = useState<"mail" | "calendar" | null>(
    null,
  );
  const [redirecting, setRedirecting] = useState(false);

  const consent = account.calendarConsent;
  // 古いサーバー (カレンダーの項目が無い) では出さない。
  if (consent === undefined) return null;
  const enabled = account.calendarEnabled === true;
  const mailEnabled = account.mailEnabled !== false;
  // メールの接続先が無いアカウント (CalDAV だけで追加したもの) は、メールを使えない。
  const mailAvailable =
    account.protocol === "graph" || account.imapHost != null;
  const provider = calendarOAuthProviderOf(account);
  // CalDAV で追加したアカウントなど、同意の仕組みが無くてもカレンダーの出どころがあるものは切り替えられる。
  // オンのままのものも、止められるよう切り替えは出す。
  const icloud = usesIcloudCalendar(account);
  const unavailable =
    consent === "not_applicable" &&
    !enabled &&
    !icloud &&
    !hasCaldavSource(account);
  const passwordGmail =
    account.provider === "gmail" && account.authType === "password";

  const changeMail = (checked: boolean) => {
    setError(null);
    setSaving(true);
    onUpdated({ ...account, mailEnabled: checked });
    updateAccountFeatures(account.id, { mailEnabled: checked })
      .then(onUpdated)
      .catch((cause) => {
        onUpdated(account);
        if (
          cause instanceof ApiError &&
          cause.code === "mail_consent_required" &&
          provider
        ) {
          setConfirming("mail");
          return;
        }
        setError(
          cause instanceof ApiError && cause.code === "feature_required"
            ? "メールとカレンダーを両方オフにはできません。使わないアカウントは削除してください。"
            : "変更を保存できませんでした。もう一度お試しください。",
        );
      })
      .finally(() => setSaving(false));
  };

  const change = (checked: boolean) => {
    setError(null);
    setSaving(true);
    // 押してすぐ画面に反映し、保存できなければ元に戻す。
    onUpdated({ ...account, calendarEnabled: checked });
    // iCloud のメールのアカウントで初めてオンにするときは、CalDAV に入れるかを確かめてもらう。
    const save =
      checked && icloud && !hasCaldavSource(account)
        ? enableIcloudCalendar(account.id)
        : updateAccountFeatures(account.id, { calendarEnabled: checked });
    save
      .then(onUpdated)
      .catch((cause) => {
        onUpdated(account);
        if (
          cause instanceof ApiError &&
          cause.code === "consent_required" &&
          provider
        ) {
          setConfirming("calendar");
          return;
        }
        if (icloud && cause instanceof ApiError && cause.status === 422) {
          setError(
            cause.code === "auth_failed"
              ? "iCloud カレンダーにログインできませんでした。Apple ID がこのメールアドレスと違う場合は、「アカウントを追加」の iCloud で「Apple ID がこのアドレスと違う」を開いて追加してください。"
              : "iCloud カレンダーに接続できませんでした。時間をおいてもう一度お試しください。",
          );
          return;
        }
        if (cause instanceof ApiError && cause.code === "feature_required") {
          setError(
            "メールとカレンダーを両方オフにはできません。使わないアカウントは削除してください。",
          );
          return;
        }
        setError("変更を保存できませんでした。もう一度お試しください。");
      })
      .finally(() => setSaving(false));
  };

  const login = async () => {
    if (!provider || !confirming) return;
    setRedirecting(true);
    try {
      window.location.assign(
        await startOAuthLogin(provider, account.id, {
          ...(confirming === "mail" ? { mail: true } : { calendar: true }),
          returnTo: accountSettingsPath(account.id),
        }),
      );
      // スマホアプリとデスクトップ版では、ログイン画面はアプリの外のブラウザーで開き、この画面は残る。
      if (usesAppOAuth()) {
        setRedirecting(false);
        setConfirming(null);
      }
    } catch {
      setRedirecting(false);
      setConfirming(null);
      setError(
        "ログイン画面を開けませんでした。時間をおいてもう一度お試しください。",
      );
    }
  };

  const name = provider ? PROVIDER_NAMES[provider] : "";
  let description: string;
  if (unavailable) {
    description =
      "このアカウントには、Orbit から使えるカレンダーがありません。メールのログインからカレンダーを使えるのは、Google、Microsoft、iCloud のアカウントです。";
  } else if (icloud) {
    description = "iCloud カレンダーの予定を、Orbit のカレンダーに表示します。";
  } else if (provider === "google") {
    description = "Google カレンダーの予定を、Orbit のカレンダーに表示します。";
  } else if (provider === "microsoft") {
    description = "Outlook の予定表を、Orbit のカレンダーに表示します。";
  } else {
    description = "このアカウントのカレンダーを、Orbit に表示します。";
  }
  if (!enabled && consent === "required") {
    description += `オンにすると、カレンダーの権限を追加するため、${name} にもう一度ログインします。`;
  }

  let mailDescription = mailAvailable
    ? `${mailServiceOf(account)} のメールを、Orbit のメールに表示します。オフにすると、メールのサイドバーに出なくなります (取り込んだメールは消えません)。`
    : "このアカウントにはメールの接続先がありません (カレンダーだけで追加したアカウントです)。";
  if (!mailEnabled && account.mailConsent === "required") {
    mailDescription += `オンにすると、メールの権限を追加するため、${name} にもう一度ログインします。`;
  }
  // 最後の 1 つはオフにできない。
  const mailLocked = mailEnabled && !enabled;
  const calendarLocked = enabled && !mailEnabled;

  return (
    <div className="flex flex-col gap-3">
      <h3 id={`${id}-heading`} className="font-semibold text-base">
        このアカウントで使うもの
      </h3>
      <fieldset
        aria-labelledby={`${id}-heading`}
        className="flex min-w-0 flex-col divide-y rounded-lg border"
      >
        <div className="flex items-start gap-3 px-3 py-3">
          <MailIcon
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p
              id={`${id}-mail`}
              className={
                mailAvailable
                  ? "font-medium text-sm"
                  : "font-medium text-muted-foreground text-sm"
              }
            >
              メール
            </p>
            <p
              id={`${id}-mail-description`}
              className="text-muted-foreground text-xs leading-relaxed"
            >
              {mailDescription}
            </p>
          </div>
          <Switch
            aria-labelledby={`${id}-mail`}
            aria-describedby={`${id}-mail-description`}
            checked={mailEnabled && mailAvailable}
            disabled={!mailAvailable || mailLocked || saving || redirecting}
            onCheckedChange={changeMail}
          />
        </div>
        <div className="flex items-start gap-3 px-3 py-3">
          <CalendarDaysIcon
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p
              id={`${id}-calendar`}
              className={
                unavailable
                  ? "font-medium text-muted-foreground text-sm"
                  : "font-medium text-sm"
              }
            >
              カレンダー
            </p>
            <p
              id={`${id}-calendar-description`}
              className="text-muted-foreground text-xs leading-relaxed"
            >
              {description}
            </p>
          </div>
          <Switch
            aria-labelledby={`${id}-calendar`}
            aria-describedby={`${id}-calendar-description`}
            checked={enabled}
            disabled={unavailable || calendarLocked || saving || redirecting}
            onCheckedChange={change}
          />
        </div>
      </fieldset>
      {(mailLocked || calendarLocked) && !unavailable && (
        <p className="text-muted-foreground text-xs">
          両方をオフにはできません。使わないアカウントは削除してください。
        </p>
      )}
      {enabled && account.calendarError && (
        <p className="flex items-start gap-1 text-destructive text-xs">
          <CircleAlertIcon
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span className="line-clamp-3">
            カレンダーを同期できません: {account.calendarError}
          </span>
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !redirecting) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {name} にもう一度ログインしますか？
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === "mail" ? "メール" : "カレンダー"}
              の権限を追加するため、もう一度ログインします。
              {name} の確認画面で、
              {confirming === "mail" ? "メール" : "カレンダー"}
              へのアクセスを許可してください。
              {passwordGmail &&
                " このアカウントは、アプリ パスワードから Google でのログインに切り替わります。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={redirecting}>
              キャンセル
            </AlertDialogCancel>
            <AlertDialogAction disabled={redirecting} onClick={login}>
              {redirecting ? "ログイン画面を開いています…" : "ログインする"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
