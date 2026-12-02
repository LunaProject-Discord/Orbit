"use client";

import { cn } from "cn";
import {
  ShieldCheckIcon,
  TriangleAlertIcon,
  UserRoundIcon,
} from "lucide-react";
import { useState } from "react";
import {
  senderWarningLabel,
  severeWarning,
} from "@/components/mail/sender-check";
import type { Address, SenderCheck } from "@/lib/api";
import { useSenderIcon } from "@/lib/sender-icon";

/**
 * 差出人のアイコン。BIMI のロゴ、Gravatar、ドメインのファビコンの順に探し
 * (どれを使うかは lib/sender-icon.ts)、無ければ人のアイコン (UserRound) を出す。
 * 画像が届くまでは人のアイコンを出しておき、届いたら上に重ねる。
 */
export function SenderAvatar({
  address,
  check,
  enabled = true,
  contact = false,
  badge = false,
  className,
}: {
  address: Address | undefined;
  check: SenderCheck | null | undefined;
  /** false なら画像を探さず、人のアイコンだけを出す。 */
  enabled?: boolean;
  /** 差出人でない相手 (宛先、宛先の候補)。証明書で確かめた BIMI のロゴと Gravatar だけを使う。 */
  contact?: boolean;
  /**
   * 右下に送信元の印を重ねる。注意 (認証の不合格・認証なし・名前の食い違い) があれば赤か黄色の
   * 印、BIMI のロゴの証明書で確かめられた送信元なら緑の盾。合格しただけでは何も重ねない
   * (似せたドメインでも合格するため)。印は読み上げないので、名前の横の印 (sender-check.tsx) と併せて使う。
   */
  badge?: boolean;
  /** 大きさと文字の大きさ (size-9 text-sm など)。 */
  className?: string;
}) {
  const icon = useSenderIcon(address?.address, check, enabled, contact);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = icon && icon.url !== failed ? icon : null;
  const warning = badge && senderWarningLabel(check) !== null;
  const bimi = badge && !warning && icon?.source === "bimi";
  return (
    <span
      aria-hidden="true"
      data-slot="sender-avatar"
      className={cn("relative flex shrink-0 select-none", className)}
    >
      <span className="relative flex size-full items-center justify-center overflow-hidden rounded-full bg-muted font-medium">
        <UserRoundIcon className="size-[55%] text-muted-foreground" />
        {shown && (
          // biome-ignore lint/performance/noImgElement: 取得済みの blob を表示するだけなので、画像の最適化は要らない
          <img
            src={shown.url}
            alt=""
            draggable={false}
            onError={() => setFailed(shown.url)}
            className={cn(
              "absolute inset-0 size-full",
              // サイトのアイコンは小さく透過していることが多いので、白地に余白を付けて出す。
              shown.source === "favicon"
                ? "bg-white object-contain p-[18%]"
                : "bg-white object-cover",
            )}
          />
        )}
      </span>
      {(warning || bimi) && (
        <span
          data-slot="sender-avatar-badge"
          data-badge={warning ? "warning" : "bimi"}
          className="-right-[8%] -bottom-[8%] absolute flex size-[46%] min-h-3 min-w-3 items-center justify-center rounded-full bg-background"
        >
          {warning ? (
            <TriangleAlertIcon
              className={cn(
                "size-[78%]",
                severeWarning(check)
                  ? "text-destructive"
                  : "text-amber-600 dark:text-amber-400",
              )}
              strokeWidth={2.5}
            />
          ) : (
            <ShieldCheckIcon
              className="size-[82%] text-emerald-600 dark:text-emerald-400"
              strokeWidth={2.5}
            />
          )}
        </span>
      )}
    </span>
  );
}
