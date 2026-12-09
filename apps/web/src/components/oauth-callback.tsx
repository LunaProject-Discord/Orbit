"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { sharedMailboxErrorMessage } from "@/components/mail/shared-mailbox-dialog";
import { buttonVariants } from "@/components/ui/button";
import {
  ApiError,
  completeOAuthLogin,
  NetworkError,
  type OAuthProvider,
} from "@/lib/api";
import {
  appOAuthUrl,
  isAppOAuthReturn,
  usesAppOAuth,
} from "@/lib/native/oauth";
import { useOrbitPageTitle } from "@/lib/page-title";

const names: Record<OAuthProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

function messageOf(provider: OAuthProvider, error: unknown): string {
  const name = names[provider];
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認して、もう一度お試しください。";
  }
  if (error instanceof ApiError) {
    const body = (error.body ?? {}) as { detail?: string };
    const detail = body.detail ? ` (${body.detail})` : "";
    switch (error.code) {
      case "invalid_state":
        return "ログインの有効期限が切れたか、別の利用者が始めたログインです。もう一度最初からお試しください。";
      case "account_exists":
        return "このメールアドレスは、すでに別の設定のアカウントとして追加されています。先にそのアカウントを削除してください。";
      case "no_refresh_token":
        return `${name} から継続的なアクセスの許可を得られませんでした。もう一度お試しください。`;
      case "scope_missing":
        return provider === "google"
          ? "Gmail のメールへのアクセスが許可されませんでした。もう一度ログインし、確認画面でメールへのアクセスにチェックを入れてください。カレンダーだけを使う場合は、追加の画面でメールをオフにしてください。"
          : "Microsoft のメールへのアクセスが許可されませんでした。もう一度ログインし、確認画面でメールへのアクセスを許可してください。カレンダーだけを使う場合は、追加の画面でメールをオフにしてください。";
      case "imap_unavailable":
        return `Gmail に IMAP で接続できませんでした。Google Workspace のアカウントでは、管理者が IMAP を無効にしている場合があります。${detail}`;
      case "oauth_failed":
        return `${name} のログインを完了できませんでした。${detail}`;
      case "connection_failed":
        return `${name} のサーバーに接続できませんでした。時間をおいてもう一度お試しください。${detail}`;
      case "google_not_configured":
      case "microsoft_not_configured":
        return `このサーバーでは ${name} アカウントの追加が設定されていません。`;
    }
  }
  return "アカウントを追加できませんでした。時間をおいてもう一度お試しください。";
}

/** ログイン画面が返すエラー (利用者による取り消しなど) の説明。 */
function providerErrorOf(
  provider: OAuthProvider,
  params: URLSearchParams,
): string {
  const name = names[provider];
  if (params.get("error") === "access_denied") {
    return `${name} へのログイン、またはアクセスの許可が取り消されました。`;
  }
  const description = params.get("error_description")?.split(/\r?\n/)[0];
  return `${name} のログインでエラーが発生しました。${description ? ` (${description})` : ""}`;
}

/**
 * Google / Microsoft のログイン画面からの戻り先。
 * URL に付いてきた code と state を API に渡してアカウントを追加し、受信トレイへ移る。
 */
export function OAuthCallback({ provider }: { provider: OAuthProvider }) {
  useOrbitPageTitle("アカウントの追加");
  const auth = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  /** code は 1 回しか使えないので、二重に送らない。 */
  const started = useRef(false);
  const signedIn = auth.status === "signed-in";
  const name = names[provider];
  /**
   * スマホアプリから始めたログインが、ブラウザーの Web 版へ戻ってきたとき。
   * このページでは追加せず、受け取った内容をアプリへ引き渡す (アプリへ戻る URL を入れる)。
   */
  const [appUrl, setAppUrl] = useState<string | null>(null);
  /** ログインは済んだが、頼んでいた共有メールボックスを足せなかった。 */
  const [sharedFailed, setSharedFailed] = useState<{
    message: string;
    returnTo: string;
  } | null>(null);
  /**
   * カレンダーの権限を求めたのに許可されなかったとき。ログイン (追加) 自体は済んでいるので、
   * 知らせてから、戻り先へ進んでもらう。disabled は、使っていたカレンダーをサーバーがオフにしたこと。
   */
  const [calendarDenied, setCalendarDenied] = useState<{
    created: boolean;
    disabled: boolean;
    returnTo: string;
  } | null>(null);

  useEffect(() => {
    if (started.current) return;
    if (!usesAppOAuth() && isAppOAuthReturn(window.location.search)) {
      started.current = true;
      const url = appOAuthUrl(provider, window.location.search);
      // code を履歴やリファラーに残さない。
      window.history.replaceState(null, "", window.location.pathname);
      setAppUrl(url);
      // 自動で戻れないブラウザーもあるので、ボタンも出しておく。
      window.location.assign(url);
      return;
    }
    if (!signedIn) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    // code を履歴やリファラーに残さない。
    window.history.replaceState(null, "", window.location.pathname);
    const code = params.get("code");
    const state = params.get("state");
    if (params.get("error")) {
      setError(providerErrorOf(provider, params));
      return;
    }
    if (!code || !state) {
      setError(
        "ログインの情報が見つかりません。もう一度最初からお試しください。",
      );
      return;
    }
    completeOAuthLogin(provider, code, state)
      .then((result) => {
        if (result.sharedMailbox && "error" in result.sharedMailbox) {
          setSharedFailed({
            message: sharedMailboxErrorMessage(result.sharedMailbox.error),
            returnTo: result.returnTo,
          });
          return;
        }
        if (
          result.calendarDisabled ||
          (result.calendarRequested && result.calendarGranted === false)
        ) {
          setCalendarDenied({
            created: !result.reauth,
            disabled: result.calendarDisabled,
            returnTo: result.returnTo,
          });
          return;
        }
        router.replace(result.returnTo);
      })
      .catch((cause) => setError(messageOf(provider, cause)));
  }, [signedIn, router, provider]);

  if (appUrl) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-semibold text-xl">アプリに戻ります</h1>
        <p className="max-w-md text-muted-foreground text-sm">
          {name}{" "}
          のログインが済みました。自動で戻らないときは、下のボタンを押してください。
        </p>
        <a href={appUrl} className={buttonVariants()}>
          Orbit に戻る
        </a>
      </main>
    );
  }

  if (sharedFailed) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-semibold text-xl">
          共有メールボックスを追加できませんでした
        </h1>
        <p role="alert" className="max-w-md text-muted-foreground text-sm">
          {name} へのログインは済みました。{sharedFailed.message}
        </p>
        <Link
          href={sharedFailed.returnTo}
          className={buttonVariants({ variant: "outline" })}
        >
          {sharedFailed.returnTo === "/" ? "受信トレイに戻る" : "設定に戻る"}
        </Link>
      </main>
    );
  }

  if (calendarDenied) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <h1 className="font-semibold text-xl">
          カレンダーへのアクセスが許可されませんでした
        </h1>
        <p role="alert" className="max-w-md text-muted-foreground text-sm">
          {calendarDenied.disabled
            ? "カレンダーの権限が外されたので、カレンダーをオフにしました。"
            : calendarDenied.created
              ? `${name} アカウントは、メールだけで追加しました。`
              : `${name} へのログインは済みましたが、カレンダーは使わないままです。`}
          カレンダーを使うには、設定のアカウントで「カレンダーを使う」をオンにし、
          {name} の確認画面でカレンダーへのアクセスを許可してください。
        </p>
        <Link
          href={calendarDenied.returnTo}
          className={buttonVariants({ variant: "outline" })}
        >
          {calendarDenied.returnTo === "/"
            ? "受信トレイに戻る"
            : calendarDenied.returnTo.startsWith("/calendar")
              ? "カレンダーに戻る"
              : "設定に戻る"}
        </Link>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      {error ? (
        <>
          <h1 className="font-semibold text-xl">
            {name} アカウントを追加できませんでした
          </h1>
          <p role="alert" className="max-w-md text-muted-foreground text-sm">
            {error}
          </p>
          <Link href="/" className={buttonVariants({ variant: "outline" })}>
            受信トレイに戻る
          </Link>
        </>
      ) : (
        <output className="text-muted-foreground text-sm">
          {name} アカウントを追加しています…
        </output>
      )}
    </main>
  );
}
