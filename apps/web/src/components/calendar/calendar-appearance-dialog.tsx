"use client";

import { type FormEvent, useId, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import type { Calendar } from "@/lib/calendar/api";
import { isMergedCalendar } from "@/lib/calendar/merged-calendars";

/** 名前・説明・色を同期先へ書き戻すカレンダーの種類。 */
const SYNCED_SOURCES = new Set<Calendar["source"]>([
  "google",
  "microsoft",
  "caldav",
]);

/** カレンダーの見た目で変えられる項目。 */
export type CalendarAppearance = {
  name?: string;
  description?: string | null;
  color?: string | null;
};

/** そのカレンダーで変えられる項目。まとめた「誕生日」「祝日」は色だけ。 */
export function appearanceFields(calendar: Calendar): {
  name: boolean;
  description: boolean;
} {
  if (isMergedCalendar(calendar)) return { name: false, description: false };
  const synced = SYNCED_SOURCES.has(calendar.source);
  return {
    name: synced || calendar.source === "local" || calendar.source === "ics",
    description: synced || calendar.source === "local",
  };
}

/** 色を選んだか。同期するカレンダーは同期先の色を持つので、印 (colorCustom) で見る。 */
function colorChosen(calendar: Calendar): boolean {
  if (SYNCED_SOURCES.has(calendar.source)) return calendar.colorCustom === true;
  return calendar.color !== null;
}

function explanation(calendar: Calendar): string {
  if (isMergedCalendar(calendar)) {
    return `「${calendar.name}」にまとめたカレンダーすべての色を変えます。この設定は、すべての端末で共通です。`;
  }
  if (SYNCED_SOURCES.has(calendar.source)) {
    return "変えた名前・説明・色は同期先のカレンダーにも反映します。同期先で変えられない項目は、このアプリの中だけで使います。同期先で変わったときは、新しい方に合わせます。";
  }
  if (calendar.source === "ics") {
    return "名前と色は、このアプリの中だけで使います。購読しているカレンダーは変わりません。";
  }
  return "この設定は、すべての端末で共通です。";
}

/**
 * カレンダーの名前・説明・色を変えるダイアログ。作りはメールのフォルダの「役割と見た目」に合わせる。
 * スマホ幅では、画面の下から出るシートになる。
 */
export function CalendarAppearanceDialog({
  calendar,
  color,
  accountDefault,
  onSave,
  onClose,
}: {
  /** 変えるカレンダー。null なら閉じている。 */
  calendar: Calendar | null;
  /** いま出している色 (色を選んでいなければ、自動で決まった色)。 */
  color: string;
  /** 色を選ばないときにアカウントの色で出すカレンダーか。 */
  accountDefault: boolean;
  onSave: (calendar: Calendar, changes: CalendarAppearance) => void;
  onClose: () => void;
}) {
  const id = useId();
  // 閉じるアニメーションの間も内容が消えないよう、最後の対象を覚えておく。
  const [shown, setShown] = useState<Calendar | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [initialColor, setInitialColor] = useState(color);
  if (calendar && calendar !== shown) {
    setShown(calendar);
    setName(calendar.name);
    setDescription(calendar.description ?? "");
    setPicked(colorChosen(calendar) ? (calendar.color ?? color) : null);
    setInitialColor(color);
  }
  const fields = shown
    ? appearanceFields(shown)
    : { name: false, description: false };
  const synced = shown ? SYNCED_SOURCES.has(shown.source) : false;
  const unsetLabel = accountDefault
    ? "アカウントの色"
    : synced
      ? "同期先の色"
      : "自動";

  const close = (open: boolean) => {
    if (!open) onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!calendar) return;
    const changes: CalendarAppearance = {};
    const trimmed = name.trim();
    if (fields.name && trimmed !== "" && trimmed !== calendar.name) {
      changes.name = trimmed;
    }
    const nextDescription = description.trim() === "" ? null : description;
    if (
      fields.description &&
      nextDescription !== (calendar.description ?? null)
    ) {
      changes.description = nextDescription;
    }
    const wasChosen = colorChosen(calendar);
    if (picked === null ? wasChosen : picked !== calendar.color || !wasChosen) {
      changes.color = picked;
    }
    onSave(calendar, changes);
    onClose();
  };

  return (
    <Dialog open={calendar !== null} onOpenChange={close}>
      <DialogContent
        data-slot="calendar-appearance-dialog"
        // スマホ幅では、画面の下に貼り付くシートにする。
        sheet
        className="flex max-h-[min(44rem,calc(100dvh-2rem))] flex-col gap-0 p-0 max-sm:[--sheet-max-height:92dvh] max-sm:[--sheet-pad:0rem] sm:max-w-md"
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="shrink-0 px-6 pt-6 pb-4 max-sm:gap-0 max-sm:px-4 max-sm:pt-0">
            <DialogTitle>「{shown?.name ?? ""}」の見た目</DialogTitle>
            <DialogDescription>
              {shown ? explanation(shown) : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 pb-2 max-sm:px-4">
            {fields.name && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-name`}>名前</Label>
                <Input
                  id={`${id}-name`}
                  value={name}
                  maxLength={200}
                  autoComplete="off"
                  placeholder={shown?.name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
            )}
            <div className="flex items-center gap-2">
              <span id={`${id}-color`} className="shrink-0 text-xs">
                色
              </span>
              <ColorPicker
                value={picked ?? initialColor}
                chosen={picked !== null}
                onChange={setPicked}
                labelledBy={`${id}-color`}
                unsetLabel={unsetLabel}
                resetLabel={`${unsetLabel}に戻す`}
              />
            </div>
            {fields.description && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-description`}>説明</Label>
                <Textarea
                  id={`${id}-description`}
                  value={description}
                  maxLength={10_000}
                  rows={3}
                  className="max-h-48"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
            )}
          </div>

          <DialogFooter className="shrink-0 px-6 pt-4 pb-6 max-sm:px-4 max-sm:pb-2">
            <Button type="button" variant="outline" onClick={onClose}>
              キャンセル
            </Button>
            <Button type="submit" disabled={fields.name && name.trim() === ""}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
