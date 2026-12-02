"use client";

import { cn } from "cn";
import {
  CalendarClockIcon,
  CircleAlertIcon,
  type LucideIcon,
  PenSquareIcon,
  SendIcon,
  Trash2Icon,
  Undo2Icon,
  WifiOffIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { avatarSize, rowPadding } from "@/components/mail/message-list";
import {
  BAND_ROW_ATTRIBUTE,
  domBandRows,
  RubberBandBox,
  useRubberBand,
} from "@/components/mail/rubber-band";
import { ScheduleDialog } from "@/components/mail/schedule-send";
import { SenderSelectButton } from "@/components/mail/sender-select-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { OutgoingMail } from "@/lib/api";
import { useDateStyle } from "@/lib/date-format-settings";
import { addressLabel, formatScheduledDate } from "@/lib/format";
import type { QueuedSend } from "@/lib/offline";
import { skipsDeleteConfirm } from "@/lib/permanent-delete";
import { usePreferences } from "@/lib/preferences";
import { shortcutLabels } from "@/lib/shortcuts";

type Props = {
  outgoing: OutgoingMail[];
  /** 端末で預かっている、接続後に送るメール。 */
  queued?: QueuedSend[];
  /** サーバーに届く状態か。 */
  online?: boolean;
  /** 預かっているメールを、編集に戻す。 */
  onEditQueued?: (item: QueuedSend) => void;
  /** 預かっているメールの送信を取り消す。 */
  onRemoveQueued?: (item: QueuedSend) => void;
  /** 送信できなかったメールを、編集して再送信。 */
  onEdit: (mail: OutgoingMail) => void;
  /** 送信待ちなら取り消し、失敗していれば一覧から消す。 */
  onRemove: (mail: OutgoingMail) => void;
  /** 予約送信の日時を変える。null なら今すぐ送る。無ければ変更のボタンを出さない。 */
  onReschedule?: (mail: OutgoingMail, at: Date | null) => void;
  /** 一覧の枠いっぱいに表示する (送信待ちの表示)。1 通も無ければ、その旨を出す。 */
  full?: boolean;
  /**
   * 複数選択 (送信待ちの表示だけ)。渡すと、メールの一覧と同じように行を選べる。
   * 行の ID は queuedKey / outgoingKey で作る。
   */
  selection?: {
    /** 一覧をスクロールさせている要素。ドラッグでの範囲選択に使う。 */
    scrollRef: RefObject<HTMLElement | null>;
    checkedIds: ReadonlySet<string>;
    /** 選択中。行を押すとチェックを切り替える。 */
    selecting: boolean;
    /** range が true なら、直前に操作した行からこの行までを選ぶ。 */
    onToggleCheck: (key: string, range: boolean) => void;
    onBandSelect: (next: Set<string>, anchor: string | null) => void;
    /**
     * 選んだ行の送信をまとめて取り消す (失敗したものは破棄する)。
     * skipConfirm は Shift を押しながらの操作。
     */
    onRemoveMany: (keys: string[], skipConfirm: boolean) => void;
  };
};

/** 一覧での行の ID。端末で預かっているメールと、サーバーにあるメールを区別する。 */
export function queuedKey(id: string): string {
  return `queued:${id}`;
}
export function outgoingKey(id: string): string {
  return `outgoing:${id}`;
}

/** 予約の日時になるまで待っているか。送信が始まったら (processing) 普通の送信中と同じ。 */
function isScheduled(mail: OutgoingMail): boolean {
  return (
    mail.status === "pending" &&
    !!mail.scheduledAt &&
    new Date(mail.scheduledAt).getTime() > Date.now()
  );
}

/** 送信を取り消せる (失敗していれば破棄できる) か。送信中のものは取り消せない。 */
export function outgoingRemovable(mail: OutgoingMail): boolean {
  return (
    mail.status === "failed" ||
    isScheduled(mail) ||
    (mail.status === "pending" && mail.lastError !== null)
  );
}

/** 行に出す操作。ボタンと右クリックメニューの両方に同じものを出す。 */
type RowAction = {
  label: string;
  icon: LucideIcon;
  /** 取り消し・破棄 (目立たせないボタンにし、メニューでは最後に分けて赤くする)。 */
  remove?: boolean;
  run: () => void;
};

/** 一覧の 1 行の内容。 */
type Row = {
  key: string;
  /** 送信できなかった。 */
  danger: boolean;
  icon: ReactNode;
  status: string;
  summary: string;
  detail: string | null;
  actions: RowAction[];
};

function recipients(mail: Pick<OutgoingMail, "to" | "cc" | "bcc">): string {
  const all = [...mail.to, ...mail.cc, ...mail.bcc];
  const first = all[0];
  if (!first) return "";
  return all.length > 1
    ? `${addressLabel(first)} ほか ${all.length - 1} 件`
    : addressLabel(first);
}

/** 預かっていたメールをサーバーに断られた理由。 */
function queuedErrorLabel(code: string | null): string {
  switch (code) {
    case "account_not_found":
      return "差出人のアカウントが見つかりません。編集して、別のアカウントを選んでください。";
    case "receive_only":
      return "差出人のアカウントは受信専用のため、送信できません。編集して、別のアカウントを選んでください。";
    case "attachment_not_found":
      return "添付ファイルがサーバーに残っていません。編集して、もう一度添付してください。";
    case "attachments_too_large":
      return "添付ファイルが大きすぎます。";
    case "no_recipients":
    case "too_many_recipients":
      return "宛先を確認してください。";
    default:
      return "サーバーに拒否されました。内容を確認して、もう一度送信してください。";
  }
}

/** まだ送り終えていないメール (接続待ち、送信中、やり直し待ち、失敗) の一覧。 */
export function OutgoingList({
  outgoing,
  queued = [],
  online = true,
  onEdit,
  onRemove,
  onEditQueued,
  onRemoveQueued,
  onReschedule,
  full = false,
  selection,
}: Props) {
  const dateStyle = useDateStyle();
  const preferences = usePreferences();
  /** 予約の日時を変えようとしているメール。 */
  const [rescheduling, setRescheduling] = useState<OutgoingMail | null>(null);
  const checkedIds = selection?.checkedIds;
  // マウスのドラッグで四角を描いて、掛かった行を選ぶ (メールの一覧と同じ)。
  const band = useRubberBand({
    scrollRef: selection?.scrollRef ?? NO_SCROLL,
    enabled: selection !== undefined && outgoing.length + queued.length > 0,
    getRows: () => domBandRows(selection?.scrollRef.current ?? null),
    getSelected: () => checkedIds ?? NO_SELECTION,
    onChange: (next, anchor) => selection?.onBandSelect(next, anchor),
  });
  if (outgoing.length === 0 && queued.length === 0) {
    if (!full) return null;
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <p className="text-muted-foreground text-sm">
          送信待ちのメールはありません。送信したメールと予約したメールは、送り終えるまでここに表示されます。
        </p>
      </div>
    );
  }

  const rows: Row[] = [
    ...queued.map((item): Row => {
      const rejected = item.error !== null;
      return {
        key: queuedKey(item.id),
        danger: rejected,
        icon: rejected ? (
          <CircleAlertIcon className="text-destructive" />
        ) : online ? (
          <SendIcon className="text-muted-foreground" />
        ) : (
          <WifiOffIcon className="text-muted-foreground" />
        ),
        status: rejected
          ? "送信できませんでした"
          : online
            ? "送信中…"
            : item.input.scheduledAt
              ? `接続後に予約します (${formatScheduledDate(item.input.scheduledAt, new Date(), dateStyle)})`
              : "接続後に自動で送信します",
        summary: `${item.input.subject || "(件名なし)"} — ${recipients(item.input)}`,
        detail: rejected ? queuedErrorLabel(item.error) : null,
        actions: [
          {
            label: rejected ? "編集して再送信" : "編集する",
            icon: PenSquareIcon,
            run: () => onEditQueued?.(item),
          },
          {
            label: rejected ? "破棄" : "送信を取り消す",
            icon: rejected ? Trash2Icon : Undo2Icon,
            remove: true,
            run: () => onRemoveQueued?.(item),
          },
        ],
      };
    }),
    ...outgoing.map((mail): Row => {
      const failed = mail.status === "failed";
      const scheduled = isScheduled(mail);
      // やり直しを待っている間は、理由を添えて取り消せるようにする。
      const waiting =
        !scheduled && mail.status === "pending" && mail.lastError !== null;
      const actions: RowAction[] = [];
      if (scheduled && onReschedule) {
        actions.push(
          {
            label: "今すぐ送信",
            icon: SendIcon,
            run: () => onReschedule(mail, null),
          },
          {
            label: "日時を変更",
            icon: CalendarClockIcon,
            run: () => setRescheduling(mail),
          },
        );
      }
      if (failed || scheduled) {
        actions.push({
          label: failed ? "編集して再送信" : "編集する",
          icon: PenSquareIcon,
          run: () => onEdit(mail),
        });
      }
      if (failed || waiting || scheduled) {
        actions.push({
          label: failed
            ? "破棄"
            : scheduled
              ? "予約を取り消す"
              : "送信を取り消す",
          icon: failed ? Trash2Icon : Undo2Icon,
          remove: true,
          run: () => onRemove(mail),
        });
      }
      return {
        key: outgoingKey(mail.id),
        danger: failed,
        icon: failed ? (
          <CircleAlertIcon className="text-destructive" />
        ) : scheduled ? (
          <CalendarClockIcon className="text-primary" />
        ) : (
          <SendIcon className="text-muted-foreground" />
        ),
        status: failed
          ? "送信できませんでした"
          : scheduled && mail.scheduledAt
            ? `${formatScheduledDate(mail.scheduledAt, new Date(), dateStyle)} に送信予定`
            : waiting
              ? "再送信しています"
              : "送信中…",
        summary: `${mail.subject || "(件名なし)"} — ${recipients(mail)}`,
        detail: mail.lastError && !scheduled ? mail.lastError : null,
        actions,
      };
    }),
  ];

  const scheduleDialog = (
    <ScheduleDialog
      open={rescheduling !== null}
      title="送信日時を変更"
      confirmLabel="変更する"
      initial={
        rescheduling?.scheduledAt ? new Date(rescheduling.scheduledAt) : null
      }
      onOpenChange={(open) => {
        if (!open) setRescheduling(null);
      }}
      onConfirm={(at) => {
        if (rescheduling) onReschedule?.(rescheduling, at);
        setRescheduling(null);
      }}
    />
  );

  const text = (row: Row) => (
    <div className="min-w-0 flex-1 text-xs">
      <p
        role={row.danger ? "alert" : "status"}
        className={row.danger ? "font-medium text-destructive" : ""}
      >
        {row.status}
      </p>
      <p className="truncate text-muted-foreground">{row.summary}</p>
      {row.detail && (
        <p className="mt-0.5 line-clamp-3 break-words text-muted-foreground">
          {row.detail}
        </p>
      )}
    </div>
  );
  const buttons = (row: Row, className: string) =>
    row.actions.length > 0 && (
      <div className={cn("flex flex-wrap gap-2", className)}>
        {row.actions.map((action) => (
          <Button
            key={action.label}
            variant={action.remove ? "ghost" : "outline"}
            size="xs"
            onClick={action.run}
          >
            {action.label}
          </Button>
        ))}
      </div>
    );

  // ほかの一覧の上に出す帯。選択はできない。
  if (!selection || !checkedIds) {
    return (
      <ul
        aria-label="送信中のメール"
        className={full ? "border-b" : "shrink-0 border-b"}
      >
        {rows.map((row) => (
          <li
            key={row.key}
            className={cn(
              "flex flex-col gap-1 border-b px-4 py-2 last:border-b-0",
              row.danger ? "bg-destructive/10" : "bg-muted/50",
            )}
          >
            <div className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-0.5 flex shrink-0 [&_svg]:size-4"
              >
                {row.icon}
              </span>
              {text(row)}
            </div>
            {buttons(row, "pl-6")}
          </li>
        ))}
        {scheduleDialog}
      </ul>
    );
  }

  // 「送信待ち」の表示。メールの一覧と同じように、行を選んでまとめて操作できる。
  const { selecting, onToggleCheck, onRemoveMany } = selection;
  // メールの一覧と同じく、行の先頭のアイコン (ここでは送信の状態) がチェックボックスを兼ねる。
  const avatar = preferences.senderIconInList;
  return (
    <div className="relative flex flex-col">
      <RubberBandBox band={band} />
      <ul aria-label="送信中のメール">
        {rows.map((row) => {
          const checked = checkedIds.has(row.key);
          const selectLabel = `${row.summary} を選択`;
          // 選んだ行の上で開いたメニューは、選んだすべての行が対象 (メールの一覧と同じ)。
          const targets =
            checked && checkedIds.size > 1
              ? rows.filter((item) => checkedIds.has(item.key))
              : null;
          const plain = row.actions.filter((action) => !action.remove);
          const removal = row.actions.filter((action) => action.remove);
          return (
            <ContextMenu lazy key={row.key}>
              <ContextMenuTrigger
                render={
                  // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは、行の先頭のチェックボックスで選ぶ
                  <li
                    {...{ [BAND_ROW_ATTRIBUTE]: row.key }}
                    onClick={(event) => {
                      // ボタンやチェックボックスを押したときは、その操作だけを行う。
                      if (
                        event.target instanceof Element &&
                        event.target.closest("button, [role=checkbox]")
                      ) {
                        return;
                      }
                      // Shift / Ctrl (Cmd) を押しながら、または選択中は、チェックを切り替える。
                      if (event.shiftKey) onToggleCheck(row.key, true);
                      else if (selecting || event.ctrlKey || event.metaKey) {
                        onToggleCheck(row.key, false);
                      }
                    }}
                    className={cn(
                      "flex select-none items-start gap-3 border-b px-4 transition-colors",
                      rowPadding[preferences.density],
                      checked
                        ? "bg-primary/10"
                        : row.danger
                          ? "bg-destructive/10"
                          : "hover:bg-muted/60",
                    )}
                  />
                }
              >
                {avatar ? (
                  <SenderSelectButton
                    address={undefined}
                    check={null}
                    icon={row.icon}
                    checked={checked}
                    label={selectLabel}
                    onToggle={(range) => onToggleCheck(row.key, range)}
                    className={avatarSize[preferences.density]}
                  />
                ) : (
                  <>
                    {selecting && (
                      <Checkbox
                        checked={checked}
                        aria-label={selectLabel}
                        // Shift を押しているかを知るため、切り替えは onClick で受ける。
                        onClick={(event) =>
                          onToggleCheck(row.key, event.shiftKey)
                        }
                        className="mt-0.5"
                      />
                    )}
                    <span
                      aria-hidden="true"
                      className="mt-0.5 flex shrink-0 [&_svg]:size-4"
                    >
                      {row.icon}
                    </span>
                  </>
                )}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  {text(row)}
                  {/* 複数選択中は、行ごとのボタンの代わりに見出しのツールバーで操作する。 */}
                  {!selecting && buttons(row, "")}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-56">
                {targets ? (
                  <ContextMenuItem
                    variant="destructive"
                    disabled={
                      !targets.some((item) =>
                        item.actions.some((action) => action.remove),
                      )
                    }
                    onClick={(event) =>
                      onRemoveMany(
                        targets.map((item) => item.key),
                        skipsDeleteConfirm(event),
                      )
                    }
                  >
                    <Undo2Icon />
                    {targets.length} 件の送信を取り消す
                    <ContextMenuShortcut>
                      {shortcutLabels.delete}
                    </ContextMenuShortcut>
                  </ContextMenuItem>
                ) : row.actions.length === 0 ? (
                  <ContextMenuItem disabled>
                    <SendIcon />
                    送信中のため、取り消せません
                  </ContextMenuItem>
                ) : (
                  <>
                    {plain.map((action) => (
                      <ContextMenuItem key={action.label} onClick={action.run}>
                        <action.icon />
                        {action.label}
                      </ContextMenuItem>
                    ))}
                    {plain.length > 0 && removal.length > 0 && (
                      <ContextMenuSeparator />
                    )}
                    {removal.map((action) => (
                      <ContextMenuItem
                        key={action.label}
                        variant="destructive"
                        onClick={action.run}
                      >
                        <action.icon />
                        {action.label}
                        {/* Delete キーは、チェックを付けた行に効く。 */}
                        {checked && (
                          <ContextMenuShortcut>
                            {shortcutLabels.delete}
                          </ContextMenuShortcut>
                        )}
                      </ContextMenuItem>
                    ))}
                  </>
                )}
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </ul>
      {scheduleDialog}
    </div>
  );
}

const NO_SCROLL: RefObject<HTMLElement | null> = { current: null };
const NO_SELECTION: ReadonlySet<string> = new Set();
