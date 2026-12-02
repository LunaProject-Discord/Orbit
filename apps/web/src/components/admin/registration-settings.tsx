"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { showNotice } from "@/components/mail/toasts";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  fetchRegistrationSettings,
  type RegistrationSettings as Settings,
  updateRegistrationSettings,
} from "@/lib/admin-api";
import { ApiError, NetworkError } from "@/lib/api";

function messageOf(error: unknown): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  return "処理できませんでした。時間をおいてもう一度お試しください。";
}

/**
 * 管理画面の「新規登録」のページ。インスタンスを公開する (招待なしで誰でも登録できる) かを決める。
 * onOpenPage は、ほかのページ (パスワード・招待) へのリンク。
 */
export function RegistrationSettings({
  onOpenPage,
}: {
  onOpenPage: (page: "password" | "invitations" | "sso") => void;
}) {
  const switchId = useId();
  const urlId = useId();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [signUpUrl, setSignUpUrl] = useState("");

  useEffect(() => {
    setSignUpUrl(`${window.location.origin}/signup`);
    const controller = new AbortController();
    fetchRegistrationSettings(controller.signal)
      .then((value) => {
        setSettings(value);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) return;
        setError(messageOf(cause));
      });
    return () => controller.abort();
  }, []);

  async function save(openRegistration: boolean) {
    setSaving(true);
    try {
      setSettings(await updateRegistrationSettings({ openRegistration }));
      showNotice(
        openRegistration
          ? "インスタンスを公開しました。招待なしで誰でも登録できます。"
          : "インスタンスを非公開にしました。招待された人だけが登録できます。",
        "info",
      );
    } catch (cause) {
      showNotice(messageOf(cause));
    } finally {
      setSaving(false);
    }
  }

  const blocked = settings !== null && !settings.passwordLogin;

  return (
    <>
      <section className="flex flex-col gap-3" data-registration>
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold text-base">インスタンスの公開</h3>
          <p className="text-muted-foreground text-sm">
            公開すると、ログイン画面に「アカウントを作成」が表示され、このサーバーのアドレスを知っている人は誰でも、招待なしで利用者を作れます。非公開
            (既定)
            のときは、招待リンクを受け取った人だけが登録できます。どちらの場合も、招待リンクはそのまま使えます。
          </p>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {settings === null && !error && (
          <p className="text-muted-foreground text-sm">読み込み中…</p>
        )}
        {settings && (
          <div className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
            <Label htmlFor={switchId} className="min-w-0 flex-1 font-normal">
              インスタンスを公開する (招待なしの新規登録を受け付ける)
            </Label>
            <Switch
              id={switchId}
              checked={settings.openRegistration}
              disabled={saving}
              onCheckedChange={(checked) => {
                if (checked) setConfirming(true);
                else void save(false);
              }}
            />
          </div>
        )}
        {blocked && (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm">
            パスワードでのログインを止めているため、公開していても新規登録はできません。{" "}
            <button
              type="button"
              className="underline underline-offset-4"
              onClick={() => onOpenPage("password")}
            >
              パスワードの設定を開く
            </button>
          </p>
        )}
      </section>

      {settings?.openRegistration && !blocked && (
        <section className="flex flex-col gap-2">
          <Label htmlFor={urlId} className="font-semibold text-base">
            登録ページ
          </Label>
          <p className="text-muted-foreground text-sm">
            ログイン画面からも開けます。登録した人のメールアドレスは確認されていないものとして扱い、シングルサインオンのアカウントとの自動の結び付けは行いません。
          </p>
          <div className="flex gap-2">
            <Input
              id={urlId}
              readOnly
              value={signUpUrl}
              className="font-mono text-xs"
              onFocus={(event) => event.target.select()}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={
                copied ? "コピーしました" : "登録ページの URL をコピー"
              }
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(signUpUrl)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false));
              }}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-1">
        <h3 className="font-semibold text-base">ほかの登録の方法</h3>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground text-sm">
          <li>
            特定の人だけを登録させたいときは、
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => onOpenPage("invitations")}
            >
              招待
            </button>
            で、有効期限と使用回数を決めたリンクを作成します。
          </li>
          <li>
            シングルサインオンで初めてログインした人を自動で作るかどうかは、
            <button
              type="button"
              className="text-foreground underline underline-offset-4"
              onClick={() => onOpenPage("sso")}
            >
              シングルサインオン
            </button>
            のサービスごとに決めます (この設定とは別です)。
          </li>
        </ul>
      </section>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>インスタンスを公開しますか？</AlertDialogTitle>
            <AlertDialogDescription>
              このサーバーのアドレスを知っている人は誰でも、招待なしで利用者を作れるようになります。作られた利用者は「利用者」のページで確認でき、無効にもできます。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                void save(true);
              }}
            >
              公開する
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
