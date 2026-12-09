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
import { useOwnAccountPhoto } from "@/lib/account-photo";
import {
  type Address,
  isInternalSender,
  isVerifiedSender,
  type SenderCheck,
} from "@/lib/api";
import { useSenderIcon } from "@/lib/sender-icon";

/**
 * 差出人のアイコン。自分のアカウントのアドレスで写真があればその写真
 * (なりすましに付けないよう、own・contact か、送信元を確かめられたときだけ)、
 * 無ければ BIMI のロゴ、Gravatar、ドメインのファビコンの順に探し
 * (どれを使うかは lib/sender-icon.ts)、無ければ人のアイコン (UserRound) を出す。
 * 画像が届くまでは人のアイコンを出しておき、届いたら上に重ねる。
 */
export function SenderAvatar({
  address,
  check,
  enabled = true,
  contact = false,
  own = false,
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
   * 自分が送ったメール (送信済み・下書き) の差出人や宛先。確認結果が無くても、
   * 自分のアドレスならアカウントの写真を出してよい。
   */
  own?: boolean;
  /**
   * 右下に送信元の印を重ねる。注意 (認証の不合格・認証なし・名前の食い違い) があれば赤か黄色の
   * 印、BIMI のロゴの証明書で確かめられた送信元なら緑の盾。合格しただけでは何も重ねない
   * (似せたドメインでも合格するため)。印は読み上げないので、名前の横の印 (sender-check.tsx) と併せて使う。
   */
  badge?: boolean;
  /** 大きさと文字の大きさ (size-9 text-sm など)。 */
  className?: string;
}) {
  const ownPhoto = useOwnAccountPhoto(
    address?.address,
    // 組織内のメールは、Exchange が差出人を確かめているので、確認済みと同じに扱う。
    enabled &&
      (own || contact || isVerifiedSender(check) || isInternalSender(check)),
  );
  const [failed, setFailed] = useState<string | null>(null);
  const photoShown = typeof ownPhoto === "string" && ownPhoto !== failed;
  // 自分の写真を出すとき (取っている間も) は、ほかの画像を探さない。
  const icon = useSenderIcon(
    address?.address,
    check,
    enabled && ownPhoto === null,
    contact,
  );
  const warning = badge && senderWarningLabel(check) !== null;
  // 緑の盾は、出している画像にかかわらず BIMI の証明書で確かめられたときに出す。
  // 写真を出しているときは上の icon を探さないので、盾のためだけに BIMI を確かめる。
  const bimiMark = useSenderIcon(
    address?.address,
    check,
    badge && !warning && ownPhoto !== null,
    false,
    true,
  );
  const bimi =
    badge &&
    !warning &&
    (icon?.source === "bimi" || bimiMark?.source === "bimi");
  const shown = photoShown
    ? { url: ownPhoto, source: "account" as const }
    : icon && icon.url !== failed
      ? icon
      : null;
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
