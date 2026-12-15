"use client";

import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  Trash2Icon,
  UserPlusIcon,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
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
  createInvitation,
  deleteInvitation,
  fetchInvitationLink,
  type Invitation,
  listInvitations,
} from "@/lib/admin-api";
import { ApiError, NetworkError } from "@/lib/api";
import { useDateStyle } from "@/lib/date-format-settings";
import { type DateStyle, formatFullDate } from "@/lib/format";

/** 有効期限の選択肢 (分)。"never" は無期限。 */
export const EXPIRY_OPTIONS = [
  { value: "30", label: "30 分" },
  { value: "60", label: "1 時間" },
  { value: "360", label: "6 時間" },
  { value: "720", label: "12 時間" },
  { value: "1440", label: "1 日" },
  { value: "10080", label: "7 日" },
  { value: "43200", label: "30 日" },
  { value: "never", label: "無期限" },
];
const DEFAULT_EXPIRY = "10080";

/** 使用回数の上限の選択肢。"unlimited" は無制限。 */
export const MAX_USES_OPTIONS = [
  { value: "unlimited", label: "無制限" },
  { value: "1", label: "1 回" },
  { value: "5", label: "5 回" },
  { value: "10", label: "10 回" },
  { value: "25", label: "25 回" },
  { value: "50", label: "50 回" },
  { value: "100", label: "100 回" },
];
const DEFAULT_MAX_USES = "1";

function messageOf(error: unknown): string {
  if (error instanceof NetworkError) {
    return "サーバーに接続できませんでした。ネットワークの状態を確認してください。";
  }
  if (error instanceof ApiError) {
    if (error.code === "email_taken") {
      return "このメールアドレスは、すでに登録されています。";
    }
    if (error.code === "too_many") {
      return "使える招待が多すぎます (50 件まで)。不要な招待を取り消してください。";
    }
    if (error.code === "email_requires_single_use") {
      return "メールアドレスを指定した招待は、1 回しか使えません。";
    }
  }
  return "処理できませんでした。時間をおいてもう一度お試しください。";
}

/** active = まだ使える、used-up = 使える回数を使い切った、expired = 期限切れ。 */
export type InvitationState = "active" | "used-up" | "expired";

/** 招待の状態。now は現在の時刻 (ミリ秒)。使い切った招待は、期限を過ぎても使い切りとして扱う。 */
export function invitationState(
  invitation: Pick<Invitation, "uses" | "maxUses" | "expiresAt">,
  now: number,
): InvitationState {
  if (invitation.maxUses !== null && invitation.uses >= invitation.maxUses) {
    return "used-up";
  }
  if (
    invitation.expiresAt !== null &&
    new Date(invitation.expiresAt).getTime() <= now
  ) {
    return "expired";
  }
  return "active";
}

const STATE_LABELS: Record<InvitationState, string> = {
  active: "有効",
  "used-up": "使い切り",
  expired: "期限切れ",
};

/** 使用数の表示 (「3 / 10 回」「3 回 (無制限)」)。 */
export function usesLabel(invitation: Pick<Invitation, "uses" | "maxUses">) {
  return invitation.maxUses === null
    ? `${invitation.uses} 回使用 (上限なし)`
    : `${invitation.uses} / ${invitation.maxUses} 回使用`;
}

/** 一覧での招待の呼び名。 */
function titleOf(invitation: Invitation): string {
  return invitation.label || invitation.email || "名前のない招待";
}

function detailOf(
  invitation: Invitation,
  state: InvitationState,
  style: DateStyle,
): string {
  const parts = [usesLabel(invitation)];
  if (invitation.expiresAt === null) {
    parts.push("無期限");
  } else {
    const limit = formatFullDate(invitation.expiresAt, style);
    parts.push(state === "expired" ? `${limit} に期限切れ` : `${limit} まで`);
  }
  if (invitation.email) parts.push(`${invitation.email} 専用`);
  return parts.join(" ・ ");
}

/** 管理画面の「招待」のページ。 */
export function InvitationSettings() {
  const dateStyle = useDateStyle();
  const [invitations, setInvitations] = useState<Invitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** 発行した直後のリンク (閉じたあとも、一覧のボタンからもう一度コピーできる)。 */
  const [issued, setIssued] = useState<{ url: string; title: string } | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<Invitation | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setInvitations(await listInvitations(signal));
      setNow(Date.now());
      setError(null);
    } catch (cause) {
      if (signal?.aborted) return;
      setError(messageOf(cause));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <h3 className="font-semibold text-base">招待リンク</h3>
            <p className="text-muted-foreground text-sm">
              有効期限と、登録できる人数 (使用回数)
              を決めて作成します。期限が切れるか回数を使い切ると、リンクは使えなくなります。
            </p>
          </div>
          <Button size="sm" onClick={() => setCreating(true)}>
            <UserPlusIcon />
            招待リンクを作成
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {invitations === null && !error && (
          <p className="text-muted-foreground text-sm">読み込み中…</p>
        )}
        {invitations && invitations.length === 0 && (
          <p className="rounded-lg border px-3 py-2.5 text-muted-foreground text-sm">
            まだ招待はありません。
          </p>
        )}
        {invitations && invitations.length > 0 && (
          <ul
            className="flex flex-col divide-y rounded-lg border"
            data-invitations
          >
            {invitations.map((invitation) => {
              const state = invitationState(invitation, now);
              return (
                <li
                  key={invitation.id}
                  className="flex items-start gap-2 px-3 py-2"
                  data-invitation-state={state}
                >
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-medium text-sm">
                      <span className="truncate">{titleOf(invitation)}</span>
                      <Badge
                        variant={state === "active" ? "secondary" : "outline"}
                        className="shrink-0"
                      >
                        {STATE_LABELS[state]}
                      </Badge>
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {detailOf(invitation, state, dateStyle)}
                    </p>
                    {invitation.usedBy.length > 0 && (
                      <UsedByList invitation={invitation} style={dateStyle} />
                    )}
                  </div>
                  {invitation.copyable && state === "active" && (
                    <CopyLinkButton invitation={invitation} />
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="self-start"
                    aria-label={`${titleOf(invitation)} を${state === "active" ? "取り消す" : "一覧から削除"}`}
                    onClick={() => setDeleteTarget(invitation)}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <CreateDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(invitation, url) => {
          setCreating(false);
          setIssued({ url, title: titleOf(invitation) });
          void load();
        }}
      />
      <IssuedDialog issued={issued} onClose={() => setIssued(null)} />
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget && invitationState(deleteTarget, now) === "active"
                ? "この招待を取り消しますか？"
                : "この招待を一覧から削除しますか？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && invitationState(deleteTarget, now) === "active"
                ? "渡したリンクは使えなくなります。このリンクで登録済みの利用者には影響しません。"
                : "このリンクで登録済みの利用者には影響しません。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>キャンセル</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const target = deleteTarget;
                if (!target) return;
                setDeleteTarget(null);
                deleteInvitation(target.id)
                  .catch((cause: unknown) => {
                    // ほかの端末で消してあれば、そのまま一覧を取り直す。
                    if (!(cause instanceof ApiError && cause.status === 404)) {
                      showNotice(messageOf(cause));
                    }
                  })
                  .finally(() => void load());
              }}
            >
              {deleteTarget && invitationState(deleteTarget, now) === "active"
                ? "取り消す"
                : "削除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** 発行済みの招待のリンクを、サーバーから受け取ってコピーする。 */
function CopyLinkButton({ invitation }: { invitation: Invitation }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  // コピーしたことを少しの間だけ示す。
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    setBusy(true);
    try {
      const url = await fetchInvitationLink(invitation.id);
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch (cause) {
      showNotice(
        cause instanceof ApiError && cause.code === "link_unavailable"
          ? "この招待のリンクは表示できません。必要なら新しく作成してください。"
          : cause instanceof ApiError || cause instanceof NetworkError
            ? messageOf(cause)
            : "コピーできませんでした。",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="self-start"
      disabled={busy}
      aria-label={
        copied
          ? "コピーしました"
          : `${titleOf(invitation)} の招待リンクをコピー`
      }
      title={copied ? "コピーしました" : "招待リンクをコピー"}
      onClick={() => void copy()}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

/** この招待で登録した人の一覧 (開閉できる)。 */
function UsedByList({
  invitation,
  style,
}: {
  invitation: Invitation;
  style: DateStyle;
}) {
  const more = invitation.uses - invitation.usedBy.length;
  return (
    <Collapsible className="mt-1">
      <CollapsibleTrigger className="group -ml-1 flex items-center gap-1 rounded px-1 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90" />
        登録した人 ({invitation.uses} 人)
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-1 flex flex-col gap-0.5 pl-5 text-xs">
          {invitation.usedBy.map((use, index) => (
            <li
              // 削除された利用者は名前もメールアドレスも無いので、並び順で区別する。
              key={`${use.usedAt}-${index}`}
              className="truncate"
            >
              {use.email ? (
                <>
                  {use.name}{" "}
                  <span className="text-muted-foreground">({use.email})</span>
                </>
              ) : (
                <span className="text-muted-foreground">削除された利用者</span>
              )}
              <span className="text-muted-foreground">
                {" "}
                ・ {formatFullDate(use.usedAt, style)}
              </span>
            </li>
          ))}
          {more > 0 && (
            <li className="text-muted-foreground">ほか {more} 人</li>
          )}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

function CreateDialog(props: {
  open: boolean;
  onClose: () => void;
  onCreated: (invitation: Invitation, url: string) => void;
}) {
  const labelId = useId();
  const emailId = useId();
  const expiryId = useId();
  const usesId = useId();
  const [label, setLabel] = useState("");
  const [email, setEmail] = useState("");
  const [expiry, setExpiry] = useState(DEFAULT_EXPIRY);
  const [maxUses, setMaxUses] = useState(DEFAULT_MAX_USES);
  /** メールアドレスを決めた招待は、その人だけが 1 回だけ使える。 */
  const singleUse = email.trim() !== "";
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // 開くたびに、入力を空に戻す。
  useEffect(() => {
    if (!props.open) return;
    setLabel("");
    setEmail("");
    setExpiry(DEFAULT_EXPIRY);
    setMaxUses(DEFAULT_MAX_USES);
    setError(null);
    setSubmitting(false);
  }, [props.open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { invitation, url } = await createInvitation({
        label: label.trim() || null,
        email: email.trim() || null,
        expiresInMinutes: expiry === "never" ? null : Number(expiry),
        maxUses: singleUse
          ? 1
          : maxUses === "unlimited"
            ? null
            : Number(maxUses),
      });
      props.onCreated(invitation, url);
    } catch (cause) {
      setError(messageOf(cause));
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        sheet
        className="max-sm:[--sheet-pad:1rem] max-sm:[--sheet-max-height:92dvh]"
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>招待リンクを作成</DialogTitle>
            <DialogDescription>
              作成したリンクを、招待する人に渡してください。
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={labelId}>渡す相手 (メモ)</Label>
            <Input
              id={labelId}
              value={label}
              maxLength={100}
              placeholder="例: 山田さん"
              autoComplete="off"
              onChange={(event) => setLabel(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={emailId}>登録できるメールアドレス (任意)</Label>
            <Input
              id={emailId}
              type="email"
              value={email}
              maxLength={320}
              autoComplete="off"
              onChange={(event) => setEmail(event.target.value)}
            />
            <p className="text-muted-foreground text-xs leading-relaxed">
              指定すると、このメールアドレスでしか登録できなくなります。リンクがほかの人に渡っても悪用されにくくなり、登録した人のメールアドレスは確認済みとして扱います。
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor={expiryId}>有効期限</Label>
              <Select
                items={EXPIRY_OPTIONS}
                value={expiry}
                onValueChange={(next) => {
                  if (typeof next === "string") setExpiry(next);
                }}
              >
                <SelectTrigger id={expiryId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={usesId}>使用回数の上限</Label>
              <Select
                items={MAX_USES_OPTIONS}
                value={singleUse ? "1" : maxUses}
                disabled={singleUse}
                onValueChange={(next) => {
                  if (typeof next === "string") setMaxUses(next);
                }}
              >
                <SelectTrigger id={usesId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MAX_USES_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="-mt-2 text-muted-foreground text-xs leading-relaxed">
            {singleUse
              ? "メールアドレスを指定した招待は、その人が 1 回だけ使えます。"
              : "1 回の使用で 1 人が登録できます。無期限・無制限にすると、リンクを知っている人は誰でも登録できるので、渡す相手に注意してください。"}
          </p>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              キャンセル
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? "作成中…" : "作成"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function IssuedDialog(props: {
  issued: { url: string; title: string } | null;
  onClose: () => void;
}) {
  const urlId = useId();
  const [copied, setCopied] = useState(false);
  const url = props.issued?.url ?? "";

  // 別のリンクを出すたびに、コピー済みの表示を戻す。
  // biome-ignore lint/correctness/useExhaustiveDependencies: リンクが変わったときだけ戻す。
  useEffect(() => setCopied(false), [url]);

  return (
    <Dialog
      open={props.issued !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        sheet
        className="max-sm:[--sheet-pad:1rem] max-sm:[--sheet-max-height:92dvh]"
      >
        <DialogHeader>
          <DialogTitle>招待リンクを作成しました</DialogTitle>
          <DialogDescription>
            このリンクをコピーして、招待する人に渡してください。閉じたあとも、招待の一覧のコピーのボタンからもう一度コピーできます。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <Label htmlFor={urlId}>招待リンク</Label>
          <Input
            id={urlId}
            readOnly
            value={url}
            className="font-mono text-xs"
            onFocus={(event) => event.target.select()}
          />
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(url)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "コピーしました" : "リンクをコピー"}
          </Button>
          <Button type="button" onClick={props.onClose}>
            閉じる
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
