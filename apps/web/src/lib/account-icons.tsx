import { cn } from "cn";
import { type ReactNode, useState } from "react";
import {
  ACCOUNT_DOT_CLASS,
  ACCOUNT_TEXT_CLASS,
  ACCOUNT_TINT_CLASS,
  accountColorHex,
  accountColorStyle,
} from "@/lib/account-colors";
import { showsAccountPhoto, useAccountPhoto } from "@/lib/account-photo";
import type { Account } from "@/lib/api";
import { EMOJI_FONT_FAMILY, isEmojiIcon } from "@/lib/emoji/emoji";
import { LucideSvg, useIconNode } from "@/lib/lucide/icons";
import { usePreferences } from "@/lib/preferences";

/**
 * アカウントに付けられるアイコン。Lucide のアイコンの名前 (house、briefcase など) か、
 * 絵文字そのもの (🏠 など)。選んでいないアカウントには、色の点を出す。
 */
export type AccountIconName = string;

const SIZES = {
  /** サイドバーや設定画面。 */
  md: { box: "size-6 rounded-md", icon: "size-4", emoji: "text-sm" },
  /** 設定のアカウントの詳細の見出し。 */
  lg: { box: "size-10 rounded-lg", icon: "size-6", emoji: "text-xl" },
  /** メールの一覧など、文字の横に小さく出すとき。 */
  sm: { box: "size-5 rounded", icon: "size-3.5", emoji: "text-xs" },
} as const;

/** マークに使うアカウントの項目。写真の項目は、渡されたときだけ使う。 */
export type AccountMarkTarget = Pick<Account, "id" | "icon"> &
  Partial<Pick<Account, "photoIcon" | "photoHash">>;

/**
 * アカウントのマーク。アイコンか絵文字を選んでいれば、アカウントの色を薄めた背景の上に、
 * アカウントの色のアイコン (絵文字はそのままの色) を出す。
 * 選んでおらずプロフィール写真があれば (showsAccountPhoto)、写真を出す。
 * どちらも無い (または無くなった名前の) ときは、背景を付けずに色の点を出す。
 */
export function AccountMark({
  accounts,
  account,
  size = "md",
  className,
}: {
  accounts: readonly Pick<Account, "id" | "color" | "createdAt">[];
  account: AccountMarkTarget;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const style = accountColorStyle(accountColorHex(accounts, account.id));
  const photo = useAccountPhoto(
    account.id,
    showsAccountPhoto(account) ? account.photoHash : null,
  );
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const emoji =
    account.icon !== null && isEmojiIcon(account.icon) ? account.icon : null;
  const node = useIconNode(emoji ? null : account.icon);
  const sizes = SIZES[size];
  const box = cn(
    "flex shrink-0 items-center justify-center",
    sizes.box,
    ACCOUNT_TINT_CLASS,
    className,
  );
  // 写真を取っている間 (undefined) は、色を薄めた背景だけを出しておく (点から写真へ変わって見えないように)。
  if (photo !== null && photo !== failedPhoto) {
    return (
      <span
        aria-hidden="true"
        style={style}
        className={cn(box, "overflow-hidden")}
      >
        {photo && (
          // biome-ignore lint/performance/noImgElement: 取得済みの blob を表示するだけなので、画像の最適化は要らない
          <img
            src={photo}
            alt=""
            draggable={false}
            onError={() => setFailedPhoto(photo)}
            className="size-full object-cover"
          />
        )}
      </span>
    );
  }
  if (emoji) {
    return (
      <span
        aria-hidden="true"
        style={style}
        className={cn(box, "overflow-hidden")}
      >
        <span
          style={{ fontFamily: EMOJI_FONT_FAMILY }}
          className={cn("leading-none", sizes.emoji)}
        >
          {emoji}
        </span>
      </span>
    );
  }
  // 図形を読み込んでいる間 (undefined) は、背景だけを出しておく (点からアイコンへ変わって見えないように)。
  if (node !== null) {
    return (
      <span aria-hidden="true" style={style} className={box}>
        {node && (
          <LucideSvg
            node={node}
            className={cn(sizes.icon, ACCOUNT_TEXT_CLASS)}
          />
        )}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn(
        "flex shrink-0 items-center justify-center",
        size === "lg" ? "size-10" : size === "md" ? "size-6" : "size-2",
        className,
      )}
    >
      <span
        className={cn(
          "rounded-full",
          size === "lg" ? "size-3" : "size-2",
          ACCOUNT_DOT_CLASS,
        )}
      />
    </span>
  );
}

/**
 * 複数のアカウントのメールが並ぶ所で、どのアカウントのものかを示す小さな印。
 * 設定 (一覧の表示 → アカウントのマークの種類) が「設定したアイコン」で、アイコンか絵文字を
 * 選んでいるアカウントなら、その印を出す。それ以外は色の点を出す。
 */
export function AccountListMark({
  accounts,
  account,
  dotClass = "size-2",
  className,
}: {
  accounts: readonly Pick<Account, "id" | "color" | "createdAt">[];
  account: AccountMarkTarget;
  /** 色の点の大きさ。 */
  dotClass?: string;
  className?: string;
}) {
  const { accountMarkStyle } = usePreferences();
  if (
    accountMarkStyle === "icon" &&
    (account.icon !== null || showsAccountPhoto(account))
  ) {
    return (
      <AccountMark
        accounts={accounts}
        account={account}
        size="sm"
        className={className}
      />
    );
  }
  return (
    <AccountDot
      accounts={accounts}
      accountId={account.id}
      className={cn(dotClass, className)}
    />
  );
}

/** アカウントの色の点。中に文字を置くときは ACCOUNT_ON_CLASS を付ける。 */
export function AccountDot({
  accounts,
  accountId,
  className,
  children,
}: {
  accounts: readonly Pick<Account, "id" | "color" | "createdAt">[];
  accountId: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      aria-hidden="true"
      style={accountColorStyle(accountColorHex(accounts, accountId))}
      className={cn("shrink-0 rounded-full", ACCOUNT_DOT_CLASS, className)}
    >
      {children}
    </span>
  );
}
