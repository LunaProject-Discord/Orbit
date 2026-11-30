"use client";

import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ToolbarButton } from "@/components/toolbar-button";
import { Checkbox } from "@/components/ui/checkbox";
import { TooltipProvider } from "@/components/ui/tooltip";

type Props = {
  /** 読み上げ用の名前 (「選択した下書きの操作」など)。 */
  label: string;
  /** チェックを付けた行の数。 */
  count: number;
  /** 一覧の行の数。 */
  total: number;
  /** 1 件も選んでいないときの文言 (「下書きを選択」など)。 */
  emptyText: string;
  onSelectAll: (checked: boolean) => void;
  /** 選択を解除。 */
  onClose: () => void;
  /** 選んだ行への操作のボタン。 */
  children: ReactNode;
};

/**
 * メール以外の一覧 (下書き、送信待ち) で複数の行を選んでいる間、見出しの代わりに出す
 * 操作用のツールバー。見た目と並びは、メールの一覧のもの (SelectionToolbar) に合わせる。
 */
export function ListSelectionToolbar({
  label,
  count,
  total,
  emptyText,
  onSelectAll,
  onClose,
  children,
}: Props) {
  return (
    <TooltipProvider>
      <header
        role="toolbar"
        aria-label={label}
        data-titlebar=""
        className="flex h-14 shrink-0 items-center gap-1 border-b px-4"
      >
        <Checkbox
          checked={total > 0 && count === total}
          aria-label="すべて選択"
          onCheckedChange={(checked) => onSelectAll(checked)}
        />
        <p
          className="min-w-0 flex-1 truncate pl-3 font-medium text-sm"
          aria-live="polite"
        >
          {count > 0 ? (
            <>
              {count} 件{/* スマホ幅ではボタンに場所を譲り、件数だけを出す。 */}
              <span className="max-sm:hidden">を選択中</span>
            </>
          ) : (
            emptyText
          )}
        </p>
        {children}
        <ToolbarButton label="選択を解除" onClick={onClose} className="-mr-2">
          <XIcon />
        </ToolbarButton>
      </header>
    </TooltipProvider>
  );
}
