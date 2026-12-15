"use client";

import { ChevronLeftIcon } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type Account,
  ApiError,
  addSharedMailbox,
  listAccounts,
  NetworkError,
  type SharedSentTo,
  startOAuthLogin,
} from "@/lib/api";
import { usesAppOAuth } from "@/lib/native/oauth";

/** 設定のアカウントのページ。ログインし直したあとに戻ってくる先。 */
const RETURN_TO = "/settings/common/accounts";

/** 送ったメールの控えを残す場所の選択肢。parent の文言には親のアドレスを入れる。 */
export function sharedSentToOptions(parentEmail: string) {
  return [
    { value: "shared", label: "共有メールボックスの送信済み" },
    { value: "parent", label: `${parentEmail} の送信済み` },
  ] satisfies { value: SharedSentTo; label: string }[];
}

/** 共有メールボックスを足せなかった理由の説明。 */
export function sharedMailboxErrorMessage(code: string | null): string {
  switch (code) {
    case "mailbox_inaccessible":
      return "共有メールボックスを開けませんでした。アドレスと、このアカウントにメールボックスへのフル アクセスの権限があるかを確かめてください。";
    case "account_exists":
      return "このアドレスのアカウントは、すでに追加されています。";
    case "same_as_parent":
      return "ログインしているアカウント自身のアドレスです。共有メールボックスのアドレスを入力してください。";
    case "consent_required":
      return "共有メールボックスへのアクセスが許可されませんでした。組織の管理者の同意が必要な場合があります。";
    case "connection_failed":
      return "Microsoft に接続できませんでした。時間をおいてもう一度お試しください。";
    case "microsoft_not_configured":
      return "このサーバーでは Microsoft のアカウントを使えません。";
    default:
      return "共有メールボックスを追加できませんでした。もう一度お試しください。";
  }
}

type Props = {
  /** 共有メールボックスを足す Microsoft のアカウント。null なら閉じている。 */
  parent: Account | null;
  onOpenChange: (open: boolean) => void;
  onAdded: (account: Account) => void;
};

/**
 * Microsoft 365 のアカウントに、共有メールボックスを足す。権限を持つアカウントのトークンで
 * 共有メールボックスを読み書きするので、パスワードは要らない。共有の権限にまだ同意していなければ、
 * Microsoft にログインし直して許可してもらい、戻ってきたところでサーバーが足す。
 */
export function SharedMailboxDialog({ parent, onOpenChange, onAdded }: Props) {
  return (
    <Dialog
      open={parent !== null}
      onOpenChange={(open) => {
        if (!open) onOpenChange(false);
      }}
    >
      {parent && (
        <SharedMailboxForm
          key={parent.id}
          parent={parent}
          onClose={() => onOpenChange(false)}
          onAdded={onAdded}
        />
      )}
    </Dialog>
  );
}

function SharedMailboxForm({
  parent,
  onClose,
  onAdded,
}: {
  parent: Account;
  onClose: () => void;
  onAdded: (account: Account) => void;
}) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [sentTo, setSentTo] = useState<SharedSentTo>("shared");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 共有の権限が無かった。ログインし直して許可してもらう。 */
  const [needsConsent, setNeedsConsent] = useState(false);
  const options = sharedSentToOptions(parent.email);

  const login = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign(
        await startOAuthLogin("microsoft", parent.id, {
          sharedMailbox: { email: email.trim(), sentTo },
          returnTo: RETURN_TO,
        }),
      );
      // スマホアプリとデスクトップ版では、ログイン画面はアプリの外のブラウザーで開き、この画面は残る。
      if (usesAppOAuth()) {
        setBusy(false);
        onClose();
      }
    } catch {
      setBusy(false);
      setError(
        "ログイン画面を開けませんでした。時間をおいてもう一度お試しください。",
      );
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (needsConsent) {
      void login();
      return;
    }
    setBusy(true);
    setError(null);
    addSharedMailbox(parent.id, {
      email: email.trim(),
      sentTo,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
    })
      .then((account) => {
        onAdded(account);
        onClose();
      })
      .catch((cause) => {
        if (cause instanceof ApiError && cause.code === "consent_required") {
          setNeedsConsent(true);
          return;
        }
        setError(
          cause instanceof NetworkError
            ? "サーバーに接続できませんでした。"
            : sharedMailboxErrorMessage(
                cause instanceof ApiError ? cause.code : null,
              ),
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <DialogContent
      showCloseButton={false}
      sheet
      className="max-sm:[--sheet-pad:1rem] max-sm:[--sheet-max-height:92dvh] gap-5 sm:max-w-[520px]"
    >
      <form onSubmit={submit} className="flex flex-col gap-5">
        <DialogHeader>
          <DialogTitle className="font-semibold text-lg">
            共有メールボックスを追加
          </DialogTitle>
          <DialogDescription>
            {parent.email}{" "}
            にアクセス権がある共有メールボックスを、別のアカウントとして追加します。パスワードは要りません。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-email`}>共有メールボックスのアドレス</Label>
          <Input
            id={`${id}-email`}
            type="email"
            required
            autoFocus
            autoComplete="off"
            placeholder="team@example.com"
            value={email}
            disabled={busy || needsConsent}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>表示名 (省略可)</Label>
          <Input
            id={`${id}-name`}
            maxLength={200}
            autoComplete="off"
            value={displayName}
            disabled={busy || needsConsent}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <span id={`${id}-sent`} className="font-medium text-sm">
            送ったメールの控え
          </span>
          <Select
            items={options}
            value={sentTo}
            onValueChange={(next) => {
              if (next === "shared" || next === "parent") setSentTo(next);
            }}
            disabled={busy || needsConsent}
          >
            <SelectTrigger aria-labelledby={`${id}-sent`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs leading-relaxed">
            差出人は共有メールボックスのアドレスになります。「送信者として送信」と「代理人として送信」のどちらになるかは、Microsoft
            365 の管理者が与えた権限で決まります。
          </p>
        </div>

        {needsConsent && (
          <p className="text-sm leading-relaxed">
            共有メールボックスを使う権限を許可するため、Microsoft
            にもう一度ログインします。ログインが済むと、この共有メールボックスを追加します。
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            キャンセル
          </Button>
          <Button type="submit" disabled={busy || !email.trim()}>
            {needsConsent ? "Microsoft にログイン" : "追加"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** 共有メールボックスの親にできるアカウント (Microsoft Graph で、共有メールボックスでなく、メールを使う)。 */
export function sharedMailboxParents(accounts: Account[]): Account[] {
  return accounts.filter(
    (account) =>
      account.protocol === "graph" &&
      !account.sharedParentId &&
      account.mailEnabled !== false,
  );
}

/**
 * 「アカウントを追加」の中の、共有メールボックスを足す段階。
 * - Microsoft のアカウントが 1 つなら、そのアカウントの権限で開く。
 * - 2 つ以上なら、どのアカウントの権限で開くかを選んでもらう。
 * - 1 つも無ければ、Microsoft にログインしてアカウントを足し、続けて共有メールボックスも足す。
 */
export function SharedMailboxAddStep({
  initialName,
  returnTo,
  onBack,
  onAdded,
  onRedirected,
  backLabel = "戻る",
}: {
  /** 1 画面目で入れた名前。共有メールボックスの表示名に使う。 */
  initialName: string;
  /** Microsoft のログインから戻ったときに開くパス。 */
  returnTo: string | undefined;
  onBack: () => void;
  onAdded: (account: Account) => void;
  /** スマホアプリ・デスクトップ版で、ログイン画面を外のブラウザーで開いた。 */
  onRedirected: () => void;
  backLabel?: string;
}) {
  const id = useId();
  const [parents, setParents] = useState<Account[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [parentId, setParentId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState(initialName);
  const [sentTo, setSentTo] = useState<SharedSentTo>("shared");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 選んだアカウントに共有の権限が無かった。ログインし直して許可してもらう。 */
  const [needsConsent, setNeedsConsent] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listAccounts(controller.signal)
      .then((accounts) => {
        const found = sharedMailboxParents(accounts);
        setParents(found);
        setParentId(found[0]?.id ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => controller.abort();
  }, []);

  const parent = parents?.find((item) => item.id === parentId) ?? null;
  /** Microsoft のアカウントがまだ無い。ログインして足す。 */
  const noParent = parents !== null && parents.length === 0;
  const options = sharedSentToOptions(
    parent?.email ?? "ログインする Microsoft アカウント",
  );
  const parentItems = (parents ?? []).map((item) => ({
    value: item.id,
    label: item.displayName
      ? `${item.displayName} (${item.email})`
      : item.email,
  }));

  const login = async (accountId: string | undefined) => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign(
        await startOAuthLogin("microsoft", accountId, {
          sharedMailbox: {
            email: email.trim(),
            sentTo,
            ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
          },
          ...(returnTo ? { returnTo } : {}),
        }),
      );
      if (usesAppOAuth()) {
        setBusy(false);
        onRedirected();
      }
    } catch {
      setBusy(false);
      setError(
        "ログイン画面を開けませんでした。時間をおいてもう一度お試しください。",
      );
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (noParent) {
      void login(undefined);
      return;
    }
    if (!parent) return;
    if (needsConsent) {
      void login(parent.id);
      return;
    }
    setBusy(true);
    setError(null);
    addSharedMailbox(parent.id, {
      email: email.trim(),
      sentTo,
      ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
    })
      .then(onAdded)
      .catch((cause) => {
        if (cause instanceof ApiError && cause.code === "consent_required") {
          setNeedsConsent(true);
          return;
        }
        setError(
          cause instanceof NetworkError
            ? "サーバーに接続できませんでした。"
            : sharedMailboxErrorMessage(
                cause instanceof ApiError ? cause.code : null,
              ),
        );
      })
      .finally(() => setBusy(false));
  };

  const locked = busy || needsConsent;
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="flex flex-col gap-4">
        {parents !== null && parents.length > 1 && (
          <div className="flex flex-col gap-2">
            <span id={`${id}-parent`} className="font-medium text-sm">
              アクセス権のあるアカウント
            </span>
            <Select
              items={parentItems}
              value={parentId}
              onValueChange={(next) => {
                if (typeof next === "string") {
                  setParentId(next);
                  setNeedsConsent(false);
                }
              }}
              disabled={locked}
            >
              <SelectTrigger
                aria-labelledby={`${id}-parent`}
                className="w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {parentItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {parents !== null && parents.length === 1 && parent && (
          <div className="rounded-lg border bg-muted/30 px-3 py-2">
            <p className="text-muted-foreground text-xs">
              アクセス権のあるアカウント
            </p>
            <p className="truncate font-medium text-sm">{parent.email}</p>
          </div>
        )}
        {noParent && (
          <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm leading-relaxed">
            共有メールボックスは、アクセス権のある Microsoft 365
            のアカウントの権限で開きます。続けると Microsoft
            にログインし、そのアカウントと共有メールボックスをまとめて追加します。
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-email`}>共有メールボックスのアドレス</Label>
          <Input
            id={`${id}-email`}
            type="email"
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="team@example.com"
            value={email}
            disabled={locked}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>名前 (任意)</Label>
          <Input
            id={`${id}-name`}
            maxLength={200}
            autoComplete="off"
            placeholder="サポート窓口 など"
            value={displayName}
            disabled={locked}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <span id={`${id}-sent`} className="font-medium text-sm">
            送ったメールの控え
          </span>
          <Select
            items={options}
            value={sentTo}
            onValueChange={(next) => {
              if (next === "shared" || next === "parent") setSentTo(next);
            }}
            disabled={locked}
          >
            <SelectTrigger aria-labelledby={`${id}-sent`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-xs leading-relaxed">
            差出人は共有メールボックスのアドレスになります。「送信者として送信」と「代理人として送信」のどちらになるかは、Microsoft
            365 の管理者が与えた権限で決まります。
          </p>
        </div>
      </div>

      {needsConsent && (
        <p className="text-sm leading-relaxed">
          共有メールボックスを使う権限を許可するため、Microsoft
          にもう一度ログインします。ログインが済むと、この共有メールボックスを追加します。
        </p>
      )}
      {loadFailed && (
        <p role="alert" className="text-destructive text-sm">
          アカウントの一覧を読み込めませんでした。時間をおいてもう一度お試しください。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onBack}
        >
          <ChevronLeftIcon data-icon="inline-start" />
          {backLabel}
        </Button>
        <Button
          type="submit"
          disabled={busy || parents === null || !email.trim()}
        >
          {noParent || needsConsent ? "Microsoft にログイン" : "追加"}
        </Button>
      </DialogFooter>
    </form>
  );
}
