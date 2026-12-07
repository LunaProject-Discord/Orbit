"use client";

import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { SenderAvatar } from "@/components/mail/sender-avatar";
import type { Address, SenderCheck } from "@/lib/api";

/**
 * 一覧の行の差出人アイコン。押すと、メールを開かずにその行の選択を切り替える。
 * 選択中はアイコンの代わりにチェックマークを出す。
 * 行そのもの (メールを開くボタン) の中にはボタンを置けないので、行の上に重ねて置く。
 */
export function SenderSelectButton({
  address,
  check,
  checked,
  label,
  onToggle,
  className,
  icon,
  own = false,
}: {
  address: Address | undefined;
  check: SenderCheck | null | undefined;
  /** 自分が送ったメールの相手や差出人 (SenderAvatar の own)。 */
  own?: boolean;
  /**
   * 差出人のアイコンの代わりに出す絵 (送信待ちの一覧の、送信の状態を表す絵など)。
   * 渡すと address と check は使わない。
   */
  icon?: ReactNode;
  checked: boolean;
  /** 読み上げ用の名前 (「〜 を選択」)。 */
  label: string;
  /** range は Shift を押しながら押したとき (起点からその行までをまとめて選ぶ)。 */
  onToggle: (range: boolean) => void;
  /** 位置と大きさ。 */
  className?: string;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: 見た目がアイコンとチェックマークなので、input ではなくボタンで作る
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(event: MouseEvent) => onToggle(event.shiftKey)}
      className={cn(
        "flex shrink-0 select-none rounded-full outline-none transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      {checked ? (
        <span
          aria-hidden="true"
          className="fade-in-0 zoom-in-75 flex size-full animate-in items-center justify-center rounded-full bg-primary text-primary-foreground duration-150"
        >
          <CheckIcon className="size-1/2" strokeWidth={3} />
        </span>
      ) : icon !== undefined ? (
        <span
          aria-hidden="true"
          className="flex size-full items-center justify-center rounded-full bg-muted [&_svg]:size-4"
        >
          {icon}
        </span>
      ) : (
        <SenderAvatar
          address={address}
          check={check}
          own={own}
          badge
          className="size-full text-sm"
        />
      )}
    </button>
  );
}
