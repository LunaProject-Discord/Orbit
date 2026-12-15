"use client";

import { cn } from "cn";
import { useEffect, useId, useState } from "react";
import { ColorPicker } from "@/components/mail/color-picker";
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
import { Spinner } from "@/components/ui/spinner";

/** 新しいカレンダーの最初の色。 */
const DEFAULT_COLOR = "#8b5cf6";

export type AddCalendarInput =
  | { kind: "local"; name: string; color: string }
  | { kind: "subscription"; url: string; name: string; color: string };

const MODES = [
  { value: "local", label: "新しいカレンダー" },
  { value: "subscription", label: "URL で購読" },
] as const;

const DESCRIPTIONS: Record<AddCalendarInput["kind"], string> = {
  local: "このサーバーだけに置くカレンダーを作ります。",
  subscription:
    "公開されているカレンダー (.ics) の URL を登録すると、定期的に取得して表示します。予定は書き換えられません。",
};

/**
 * カレンダーを足す。Orbit 内だけのカレンダーを作るか、ICS の URL を購読する。
 * Google、Microsoft、iCloud、CalDAV サーバーのカレンダーは「アカウントを追加」から足す。
 */
export function AddCalendarDialog({
  open,
  busy,
  error,
  onCreate,
  onClose,
  onAddAccount,
  initialUrl = null,
}: {
  open: boolean;
  /**
   * 購読する URL を入れた状態で開く (webcal: のリンクから。lib/default-apps.ts)。
   * null なら「新しいカレンダー」で開く。
   */
  initialUrl?: string | null;
  busy: boolean;
  error: string | null;
  onCreate: (input: AddCalendarInput) => void;
  onClose: () => void;
  /** 「アカウントを追加」を開く。 */
  onAddAccount: () => void;
}) {
  const id = useId();
  const [mode, setMode] = useState<AddCalendarInput["kind"]>("local");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [color, setColor] = useState(DEFAULT_COLOR);
  useEffect(() => {
    if (open) {
      setMode(initialUrl ? "subscription" : "local");
      setName("");
      setUrl(initialUrl ?? "");
      setColor(DEFAULT_COLOR);
    }
  }, [open, initialUrl]);
  const ready = mode === "local" ? name.trim() !== "" : url.trim() !== "";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      {/* スマホ幅では、画面の下に貼り付くシートにする。 */}
      <DialogContent
        sheet
        className="max-sm:[--sheet-pad:1rem] max-sm:[--sheet-max-height:92dvh]"
      >
        <DialogHeader>
          <DialogTitle>カレンダーを追加</DialogTitle>
          <DialogDescription>{DESCRIPTIONS[mode]}</DialogDescription>
        </DialogHeader>
        <div
          role="radiogroup"
          aria-label="追加のしかた"
          className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
        >
          {MODES.map((entry) => (
            // biome-ignore lint/a11y/useSemanticElements: 切り替えのボタンにラジオボタンの役割を持たせる
            <button
              key={entry.value}
              type="button"
              role="radio"
              aria-checked={mode === entry.value}
              disabled={busy}
              onClick={() => setMode(entry.value)}
              className={cn(
                "h-8 rounded-md text-sm transition-colors",
                mode === entry.value
                  ? "bg-background font-medium shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <form
          id="add-calendar-form"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || busy) return;
            onCreate(
              mode === "local"
                ? { kind: "local", name: name.trim(), color }
                : {
                    kind: "subscription",
                    url: url.trim(),
                    name: name.trim(),
                    color,
                  },
            );
          }}
        >
          {mode === "subscription" && (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-url`}>URL</Label>
              <Input
                id={`${id}-url`}
                autoFocus
                type="url"
                inputMode="url"
                placeholder="https://… または webcal://…"
                value={url}
                maxLength={2000}
                className="h-9 pointer-coarse:h-11"
                onChange={(event) => setUrl(event.target.value)}
              />
            </div>
          )}
          <div className="flex items-end gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Label htmlFor={`${id}-name`}>名前</Label>
              <Input
                id={`${id}-name`}
                autoFocus={mode === "local"}
                placeholder={
                  mode === "local"
                    ? "例: 仕事"
                    : "空ならカレンダーに書かれた名前"
                }
                value={name}
                maxLength={200}
                className="h-9 pointer-coarse:h-11"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <span
                id={`${id}-color`}
                className="font-medium text-sm leading-none"
              >
                色
              </span>
              <ColorPicker
                value={color}
                chosen={color !== DEFAULT_COLOR}
                onChange={(next) => setColor(next ?? DEFAULT_COLOR)}
                labelledBy={`${id}-color`}
                resetLabel="最初の色に戻す"
                triggerClassName="h-9 pointer-coarse:h-11"
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Google、Microsoft、iCloud、CalDAV サーバーのカレンダーは{" "}
            <button
              type="button"
              disabled={busy}
              onClick={onAddAccount}
              className="text-foreground underline underline-offset-2 disabled:opacity-60"
            >
              アカウントを追加
            </button>{" "}
            から足します。
          </p>
          {error && <p className="text-destructive text-sm">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            キャンセル
          </Button>
          <Button
            type="submit"
            form="add-calendar-form"
            disabled={!ready || busy}
          >
            {busy && <Spinner />}
            {mode === "subscription" ? "購読" : "追加"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
