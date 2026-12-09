"use client";

import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { showNotice } from "@/components/mail/toasts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ApiError, fetchMessageSource } from "@/lib/api";
import { formatSize } from "@/lib/format";
import {
  decodeSource,
  type MessageSourceTarget,
  onMessageSourceRequest,
  SOURCE_DISPLAY_LIMIT,
  sourceFilename,
} from "@/lib/message-source";
import { saveBlob } from "@/lib/save-blob";

type Content =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; blob: Blob; text: string; converted: boolean };

/** 取得できなかった理由ごとの説明。 */
export function sourceErrorMessage(code: string | null): string {
  switch (code) {
    case "account_unavailable":
      return "このアカウントは同期が止まっているため、ソースを取得できません。";
    case "not_found":
      return "メールがメールサーバーに見つかりませんでした。";
    case "too_large":
      return "メールが大きすぎるため、ソースを取得できません。";
    case "timeout":
      return "ソースの取得に時間がかかっています。少し待ってからもう一度お試しください。";
    default:
      return "ソースを取得できませんでした。もう一度お試しください。";
  }
}

/**
 * メールのソース (RFC 822 の原文) を表示する画面。lib/message-source.ts の
 * openMessageSource で開く。メールの画面に 1 つだけ置く。
 */
export function MessageSourceHost() {
  const [target, setTarget] = useState<MessageSourceTarget | null>(null);
  const [content, setContent] = useState<Content>({ status: "loading" });
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => onMessageSourceRequest(setTarget), []);

  const targetId = target?.id ?? null;
  useEffect(() => {
    if (!targetId) return;
    const controller = new AbortController();
    setContent({ status: "loading" });
    setCopied(false);
    void (async () => {
      try {
        const blob = await fetchMessageSource(targetId, controller.signal);
        const { text, converted } = decodeSource(
          new Uint8Array(await blob.arrayBuffer()),
        );
        if (!controller.signal.aborted) {
          setContent({ status: "ready", blob, text, converted });
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        setContent({
          status: "error",
          message: sourceErrorMessage(
            cause instanceof ApiError ? cause.code : null,
          ),
        });
      }
    })();
    return () => controller.abort();
  }, [targetId]);

  const ready = content.status === "ready" ? content : null;
  const truncated = ready !== null && ready.text.length > SOURCE_DISPLAY_LIMIT;

  const copy = async () => {
    if (!ready) return;
    try {
      await navigator.clipboard.writeText(ready.text);
      setCopied(true);
    } catch {
      showNotice("ソースをコピーできませんでした。");
    }
  };

  const save = async () => {
    if (!ready || !target) return;
    setSaving(true);
    try {
      await saveBlob(
        ready.blob,
        sourceFilename(target.subject),
        "message/rfc822",
      );
    } catch {
      showNotice("ソースを保存できませんでした。");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) setTarget(null);
      }}
    >
      {target && (
        <DialogContent
          // 添付ファイルのプレビューと同じ大きさ。スマホ幅では画面いっぱいに広げる。
          className="[--dialog-edge:0px] [--dialog-pad:0px] flex h-[min(90dvh,56rem)] w-[min(96vw,72rem)] max-w-none flex-col gap-3 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:rounded-none max-sm:px-3 max-sm:pt-[max(0.75rem,env(safe-area-inset-top))] max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:max-w-none"
        >
          <DialogHeader className="pr-10">
            <DialogTitle className="truncate leading-normal">
              メッセージのソース
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 max-w-full truncate">
                {target.subject || "(件名なし)"}
              </span>
              {ready && <span>{formatSize(ready.blob.size)}</span>}
              <Button
                variant="outline"
                size="xs"
                disabled={!ready}
                onClick={() => void copy()}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
                {copied ? "コピーしました" : "コピー"}
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={!ready || saving}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <DownloadIcon />}
                保存
              </Button>
            </DialogDescription>
          </DialogHeader>
          {ready?.converted && (
            <p className="text-muted-foreground text-xs">
              ISO-2022-JP や Shift_JIS
              などの本文は、読める文字に直して表示しています。元のデータのままのソースが必要なときは保存してください。
            </p>
          )}
          {truncated && (
            <p className="text-muted-foreground text-xs">
              長いため、先頭の一部だけを表示しています。すべてを見るには、コピーするか保存してください。
            </p>
          )}
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border bg-muted/30">
            {content.status === "loading" ? (
              <output className="flex items-center gap-2 text-muted-foreground text-sm">
                <Spinner className="size-4" />
                取得中です
              </output>
            ) : content.status === "error" ? (
              <p role="alert" className="p-4 text-destructive text-sm">
                {content.message}
              </p>
            ) : (
              // デスクトップ版でも文字を選んでコピーできるようにする (globals.css)。
              <pre
                data-selectable
                // biome-ignore lint/a11y/noNoninteractiveTabindex: キーボードでもスクロールできるようにする
                tabIndex={0}
                className="size-full overflow-auto whitespace-pre-wrap break-all p-4 font-mono text-xs leading-relaxed outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                {truncated
                  ? content.text.slice(0, SOURCE_DISPLAY_LIMIT)
                  : content.text}
              </pre>
            )}
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
