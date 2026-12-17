"use client";

import { MessageSquarePlusIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AttendeeStatus } from "@/lib/calendar/api";
import type { RespondOptions } from "@/lib/calendar/offline/types";

export type RsvpChoice = "accepted" | "tentative" | "declined";

const CHOICES: { status: RsvpChoice; label: string }[] = [
  { status: "accepted", label: "参加" },
  { status: "tentative", label: "未定" },
  { status: "declined", label: "不参加" },
];

/** 返事のコメントの長さの上限 (サーバーの RSVP_COMMENT_MAX と同じ)。 */
const COMMENT_MAX = 1000;

/**
 * 「出席しますか?」と、参加 / 未定 / 不参加の 3 つ並びのボタン (予定の詳細とメールの招待カードで使う)。
 * いまの出欠のボタンは塗りにする。未返信 (null) ならどれも塗らない。
 *
 * allowComment なら「コメントを付ける」で主催者へのひと言を書ける (書いてあれば、いまの出欠の
 * ボタンをもう一度押してコメントだけを送り直せる)。allowSilent なら「主催者に返事を送る」の
 * チェックを出し、外すと主催者に知らせずに出欠だけを変える (onChange の notify が false)。
 */
export function RsvpButtons({
  value,
  disabled = false,
  onChange,
  note = null,
  allowComment = false,
  allowSilent = false,
}: {
  /** いまの出欠 (未返信は null)。 */
  value: AttendeeStatus | null;
  disabled?: boolean;
  onChange: (status: RsvpChoice, options: RespondOptions) => void;
  /** ボタンの下の小さな注記。関数なら「主催者に返事を送る」の状態で変える。 */
  note?: string | null | ((notify: boolean) => string | null);
  /** コメントを付けられるか (主催者に届くカレンダーだけ)。 */
  allowComment?: boolean;
  /** 主催者に知らせない返事を選べるか。 */
  allowSilent?: boolean;
}) {
  const [notify, setNotify] = useState(true);
  const [commenting, setCommenting] = useState(false);
  const [comment, setComment] = useState("");
  const commentId = useId();
  const notifyId = useId();
  const showComment = allowComment && notify;
  const trimmed = showComment && commenting ? comment.trim() : "";
  const noteText = typeof note === "function" ? note(notify) : note;

  const send = (status: RsvpChoice) => {
    const options: RespondOptions = {};
    if (trimmed) options.comment = trimmed;
    if (allowSilent && !notify) options.notify = false;
    onChange(status, options);
    setComment("");
    setCommenting(false);
  };

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-2 p-0 text-muted-foreground text-xs">
        出席しますか?
      </legend>
      {showComment && commenting && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={commentId} className="sr-only">
            主催者へのコメント
          </Label>
          <Textarea
            id={commentId}
            value={comment}
            maxLength={COMMENT_MAX}
            disabled={disabled}
            placeholder="主催者へのコメント (返事と一緒に送ります)"
            className="max-h-32 min-h-14 text-sm"
            autoFocus
            onChange={(event) => setComment(event.target.value)}
          />
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {CHOICES.map(({ status, label }) => {
          const chosen = value === status;
          return (
            <Button
              key={status}
              type="button"
              variant={chosen ? "default" : "outline"}
              aria-pressed={chosen}
              disabled={disabled}
              className="w-full"
              onClick={() => {
                // いまの出欠でも、コメントを書いてあればコメントを送り直す。
                if (!chosen || trimmed) send(status);
              }}
            >
              {label}
            </Button>
          );
        })}
      </div>
      {(showComment || allowSilent) && (
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {showComment && !commenting ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={disabled}
              className="-ml-2 text-muted-foreground"
              onClick={() => setCommenting(true)}
            >
              <MessageSquarePlusIcon className="size-3.5" />
              コメントを付ける
            </Button>
          ) : (
            <span />
          )}
          {allowSilent && (
            <div className="flex items-center gap-2">
              <Checkbox
                id={notifyId}
                checked={notify}
                disabled={disabled}
                onCheckedChange={(checked) => setNotify(checked === true)}
              />
              <Label
                htmlFor={notifyId}
                className="font-normal text-muted-foreground text-xs"
              >
                主催者に返事を送る
              </Label>
            </div>
          )}
        </div>
      )}
      {noteText && (
        <p className="whitespace-pre-line text-muted-foreground text-xs">
          {noteText}
        </p>
      )}
    </fieldset>
  );
}
